"""Live Postgres/Redis regressions for refresh replay and open WebSockets.

The TestClient lifespan owns real connection pools and each request opens its own
database transaction. Never run concurrently with another integration session:
the suite's session fixture recreates the dedicated test database.
"""

from __future__ import annotations

import asyncio
import time
from contextlib import ExitStack
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from redis.exceptions import ConnectionError as RedisConnectionError
from sqlalchemy import delete
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from domain.entities.user import Email, User
from domain.entities.workspace import Workspace
from domain.entities.workspace_member import Role, WorkspaceMember
from infrastructure.cache.redis_refresh_token_store import RedisRefreshTokenStore
from infrastructure.config.settings import get_settings
from infrastructure.database.models import UserModel, WorkspaceModel
from infrastructure.database.repositories.sqlalchemy_user_repository import (
    SqlAlchemyUserRepository,
)
from infrastructure.database.repositories.sqlalchemy_workspace_member_repository import (
    SqlAlchemyWorkspaceMemberRepository,
)
from infrastructure.database.repositories.sqlalchemy_workspace_repository import (
    SqlAlchemyWorkspaceRepository,
)
from infrastructure.realtime.channels import delivery_channel
from infrastructure.security.jwt_token_service import JwtTokenService
from presentation.api.main import app
from presentation.api.v1.routers import ws
from presentation.dependencies.providers import get_token_service

pytestmark = [pytest.mark.integration, pytest.mark.security]


@pytest.fixture
def live_security_app(monkeypatch, test_database):
    settings = get_settings()
    monkeypatch.setattr(settings.redis, "db", 15)
    monkeypatch.setattr(ws, "_REVALIDATION_INTERVAL_SECONDS", 0.02)
    # Also bounds a failed receive assertion: an unclosed stream emits a heartbeat.
    monkeypatch.setattr(ws, "_HEARTBEAT_INTERVAL_SECONDS", 0.5)
    monkeypatch.setattr(app.state, "stream_limits", ws.StreamLimits(), raising=False)
    user = User(Email(f"live-security-{uuid4().hex}@example.com"), "unused-test-hash")
    workspace = Workspace("Live security test", user.id)

    async def seed():
        async with app.state.db.session_scope() as session:
            await SqlAlchemyUserRepository(session).save(user)
            await SqlAlchemyWorkspaceRepository(session).save(workspace)
            await SqlAlchemyWorkspaceMemberRepository(session).save(
                WorkspaceMember(workspace.id, user.id, Role.OWNER)
            )
        await app.state.redis.get_client().flushdb()

    async def cleanup():
        await app.state.redis.get_client().flushdb()
        async with app.state.db.session_scope() as session:
            await session.execute(
                delete(WorkspaceModel).where(WorkspaceModel.id == workspace.id)
            )
            await session.execute(delete(UserModel).where(UserModel.id == user.id))

    with TestClient(app) as client:
        assert client.portal is not None
        client.portal.call(seed)
        tokens = get_token_service(settings)
        token = tokens.create_access(user.id)
        try:
            yield SimpleNamespace(
                client=client,
                portal=client.portal,
                user_id=user.id,
                workspace_id=workspace.id,
                tokens=tokens,
                token=token,
                url=f"/ws/deliveries?token={token}&workspace_id={workspace.id}",
            )
        finally:
            client.portal.call(cleanup)


async def _wait_for_subscribers(workspace_id, expected):
    client = app.state.redis.get_client()
    channel = delivery_channel(workspace_id)
    async with asyncio.timeout(3):
        while (await client.pubsub_numsub(channel))[0][1] != expected:
            await asyncio.sleep(0.01)


async def _wait_for_release():
    async with asyncio.timeout(3):
        while app.state.stream_limits.total:
            await asyncio.sleep(0.01)


def _receive_event(socket):
    deadline = time.monotonic() + 3
    while time.monotonic() < deadline:
        payload = socket.receive_json()
        if payload.get("type") != "heartbeat":
            return payload
    pytest.fail("No delivery event arrived before the deadline")


@pytest.mark.parametrize("publish_after_removal", [False, True])
def test_open_socket_loses_access_after_committed_membership_removal(
    live_security_app, publish_after_removal, monkeypatch
):
    h = live_security_app
    if publish_after_removal:
        monkeypatch.setattr(ws, "_REVALIDATION_INTERVAL_SECONDS", 3600)

    async def publish(payload):
        await app.state.redis.get_client().publish(
            delivery_channel(h.workspace_id), payload
        )

    async def remove_membership():
        async with app.state.db.session_scope() as session:
            await SqlAlchemyWorkspaceMemberRepository(session).delete(
                h.workspace_id, h.user_id
            )

    with h.client.websocket_connect(h.url) as socket:
        h.portal.call(_wait_for_subscribers, h.workspace_id, 1)
        h.portal.call(publish, '{"status":"before-removal"}')
        assert _receive_event(socket) == {"status": "before-removal"}
        h.portal.call(remove_membership)
        if publish_after_removal:
            h.portal.call(publish, '{"status":"private-after-removal"}')
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_text()
        assert closed.value.code == 4401
    h.portal.call(_wait_for_subscribers, h.workspace_id, 0)
    h.portal.call(_wait_for_release)
    with pytest.raises(WebSocketDisconnect) as reconnect:
        with h.client.websocket_connect(h.url):
            pass
    assert reconnect.value.code == 4401


def test_idle_socket_closes_at_signed_access_token_expiration(live_security_app):
    h = live_security_app
    auth = get_settings().auth
    short_tokens = JwtTokenService(
        secret=auth.secret_key.get_secret_value(),
        algorithm=auth.algorithm,
        access_ttl=2,
        refresh_ttl=auth.refresh_token_ttl,
    )
    token = short_tokens.create_access(h.user_id)
    with h.client.websocket_connect(
        f"/ws/deliveries?token={token}&workspace_id={h.workspace_id}"
    ) as socket:
        h.portal.call(_wait_for_subscribers, h.workspace_id, 1)
        deadline = time.monotonic() + 4
        with pytest.raises(WebSocketDisconnect) as closed:
            while time.monotonic() < deadline:
                assert socket.receive_json() == {"type": "heartbeat"}
            pytest.fail("The socket outlived its signed access-token expiration")
        assert closed.value.code == 4401
    h.portal.call(_wait_for_subscribers, h.workspace_id, 0)
    h.portal.call(_wait_for_release)


def test_socket_admission_preserves_authentication_pool_and_recovers_capacity(
    live_security_app,
):
    h = live_security_app

    async def refresh_token():
        token, jti = h.tokens.create_refresh(h.user_id)
        await RedisRefreshTokenStore(app.state.redis.get_client()).store(
            jti, h.user_id, h.tokens.decode(token).expires_at
        )
        return token

    with ExitStack() as connections:
        for _ in range(8):
            connections.enter_context(h.client.websocket_connect(h.url))
        h.portal.call(_wait_for_subscribers, h.workspace_id, 8)
        with pytest.raises(WebSocketDisconnect) as refused:
            with h.client.websocket_connect(h.url):
                pass
        assert refused.value.code == 4429
        # Actual refresh requires Redis while all of this user's sockets are held.
        response = h.client.post(
            "/api/v1/auth/refresh", json={"refresh_token": h.portal.call(refresh_token)}
        )
        assert response.status_code == 200, response.text
        assert app.state.redis.get_client().connection_pool is not (
            app.state.redis.get_subscriber_client().connection_pool
        )
    h.portal.call(_wait_for_subscribers, h.workspace_id, 0)
    h.portal.call(_wait_for_release)
    with h.client.websocket_connect(h.url):
        h.portal.call(_wait_for_subscribers, h.workspace_id, 1)
    h.portal.call(_wait_for_release)


def test_exhausted_subscriber_pool_does_not_block_http_refresh(live_security_app):
    h = live_security_app

    async def scenario():
        connection = app.state.redis
        subscribers = connection.get_subscriber_client()
        held = []
        try:
            # Saturate the real dedicated pool, including its four reserve slots.
            for _ in range(64):
                subscription = subscribers.pubsub()
                held.append(subscription)
                await subscription.subscribe(f"pool-security:{uuid4().hex}")
            overflow = subscribers.pubsub()
            held.append(overflow)
            with pytest.raises(RedisConnectionError, match="Too many connections"):
                await overflow.subscribe(f"pool-security:{uuid4().hex}")

            original, jti = h.tokens.create_refresh(h.user_id)
            store = RedisRefreshTokenStore(connection.get_client())
            await store.store(jti, h.user_id, h.tokens.decode(original).expires_at)
            async with AsyncClient(
                transport=ASGITransport(app=app), base_url="http://test"
            ) as client:
                result = await client.post(
                    "/api/v1/auth/refresh", json={"refresh_token": original}
                )
            assert result.status_code == 200, result.text
            replacement = h.tokens.decode(result.json()["refresh_token"])
            assert not await store.exists(jti)
            assert await store.exists(replacement.jti)
        finally:
            for subscription in held:
                await subscription.aclose()

    h.portal.call(scenario)


def test_disconnect_during_reauthorization_releases_database_connection(
    live_security_app, monkeypatch
):
    h = live_security_app
    original = ws.resolve_active_membership
    lookup_started = asyncio.Event()
    calls = 0

    async def hold_second_lookup(*args):
        nonlocal calls
        member = await original(*args)
        calls += 1
        if calls > 1:
            # The real SELECT has checked out a PostgreSQL connection. Disconnect
            # while it belongs to the periodic authorization task.
            lookup_started.set()
            await asyncio.Event().wait()
        return member

    monkeypatch.setattr(ws, "resolve_active_membership", hold_second_lookup)

    async def wait_for_lookup():
        async with asyncio.timeout(3):
            await lookup_started.wait()
        assert app.state.db._engine.sync_engine.pool.checkedout() == 1

    with h.client.websocket_connect(h.url):
        h.portal.call(wait_for_lookup)
    h.portal.call(_wait_for_release)
    assert app.state.db._engine.sync_engine.pool.checkedout() == 0


def test_replayed_refresh_revokes_winner_before_its_http_response(
    live_security_app, monkeypatch
):
    h = live_security_app
    real_rotate = RedisRefreshTokenStore.rotate

    async def scenario():
        rotated, resume = asyncio.Event(), asyncio.Event()
        original, jti = h.tokens.create_refresh(h.user_id)
        store = RedisRefreshTokenStore(app.state.redis.get_client())
        await store.store(jti, h.user_id, datetime.now(UTC) + timedelta(minutes=5))

        async def delayed_rotate(self, *args):
            accepted = await real_rotate(self, *args)
            if accepted:
                rotated.set()
                await resume.wait()
            return accepted

        monkeypatch.setattr(RedisRefreshTokenStore, "rotate", delayed_rotate)
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            winner = asyncio.create_task(
                client.post("/api/v1/auth/refresh", json={"refresh_token": original})
            )
            try:
                await asyncio.wait_for(rotated.wait(), 3)
                replay = await client.post(
                    "/api/v1/auth/refresh", json={"refresh_token": original}
                )
                assert replay.status_code == 401
                assert replay.json()["code"] == "RevokedTokenError"
                resume.set()
                result = await asyncio.wait_for(winner, 3)
                assert result.status_code == 200, result.text
                replacement = result.json()["refresh_token"]
                assert not await store.exists(h.tokens.decode(replacement).jti)
                assert not await app.state.redis.get_client().exists(
                    f"user_refresh:{h.user_id}"
                )
                rejected = await client.post(
                    "/api/v1/auth/refresh", json={"refresh_token": replacement}
                )
                assert rejected.status_code == 401
                assert rejected.json()["code"] == "RevokedTokenError"
            finally:
                resume.set()
                if not winner.done():
                    winner.cancel()
                await asyncio.gather(winner, return_exceptions=True)

    h.portal.call(scenario)
