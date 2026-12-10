"""Offline WS authorization/lifecycle checks using real JWT verification."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import jwt
import anyio
import pytest
from starlette.websockets import WebSocketDisconnect

from domain.entities.workspace_member import Role, WorkspaceMember
from infrastructure.database.connection import RedisConnection
from presentation.api.v1.routers import ws

pytestmark = pytest.mark.security


@pytest.fixture
async def stream_harness(monkeypatch, token_service, workspace_member_repo):
    user_id, workspace_id = uuid4(), uuid4()
    await workspace_member_repo.save(
        WorkspaceMember(workspace_id=workspace_id, user_id=user_id, role=Role.VIEWER)
    )
    monkeypatch.setattr(
        ws, "SqlAlchemyWorkspaceMemberRepository", lambda _: workspace_member_repo
    )
    monkeypatch.setattr(ws, "_REVALIDATION_INTERVAL_SECONDS", 0.01)
    incoming, outgoing = asyncio.Queue(), asyncio.Queue()
    subscribed, unsubscribed, disconnected = (
        asyncio.Event(),
        asyncio.Event(),
        asyncio.Event(),
    )
    subscriber_client = object()

    @asynccontextmanager
    async def session_scope():
        yield object()

    class Socket:
        accepted = False
        close_code = None
        app = SimpleNamespace(
            state=SimpleNamespace(
                db=SimpleNamespace(session_scope=session_scope),
                redis=SimpleNamespace(get_subscriber_client=lambda: subscriber_client),
                stream_limits=ws.StreamLimits(),
            )
        )

        async def accept(self):
            self.accepted = True

        async def close(self, code):
            self.close_code = code

        async def send_text(self, text):
            outgoing.put_nowait(text)

        async def receive_text(self):
            await disconnected.wait()
            raise WebSocketDisconnect()

    class Subscriber:
        def __init__(self, client, resolved_workspace):
            assert client is subscriber_client
            assert resolved_workspace == workspace_id

        async def subscribe(self):
            subscribed.set()

        async def close(self):
            # Real Redis release is asynchronous and must survive cancellation.
            await asyncio.sleep(0)
            unsubscribed.set()

        async def events(self):
            while True:
                yield await incoming.get()

    monkeypatch.setattr(ws, "RedisDeliverySubscriber", Subscriber)
    socket = Socket()
    token = token_service.create_access(user_id)
    tasks = []

    async def start():
        task = asyncio.create_task(
            ws.deliveries_stream(socket, token, str(workspace_id), token_service)
        )
        tasks.append(task)
        await asyncio.wait_for(subscribed.wait(), 1)
        return task

    yield SimpleNamespace(
        socket=socket,
        token=token,
        tokens=token_service,
        start=start,
        user_id=user_id,
        workspace_id=workspace_id,
        members=workspace_member_repo,
        incoming=incoming,
        outgoing=outgoing,
        subscribed=subscribed,
        unsubscribed=unsubscribed,
        disconnected=disconnected,
    )
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)


@pytest.mark.parametrize("publish_after_removal", [False, True])
async def test_existing_member_socket_closes_after_removal(
    stream_harness, publish_after_removal, monkeypatch
):
    h = stream_harness
    if publish_after_removal:
        # Prove the disclosure check itself, independently of the idle timer.
        monkeypatch.setattr(ws, "_REVALIDATION_INTERVAL_SECONDS", 3600)
    task = await h.start()
    h.incoming.put_nowait('{"status":"success"}')
    assert await asyncio.wait_for(h.outgoing.get(), 1) == '{"status":"success"}'

    await h.members.delete(h.workspace_id, h.user_id)
    if publish_after_removal:
        h.incoming.put_nowait('{"status":"private-after-removal"}')
    await asyncio.wait_for(task, 1)
    assert h.socket.close_code == 4401
    assert h.outgoing.empty()
    assert h.unsubscribed.is_set()
    assert h.socket.app.state.stream_limits.total == 0

    # Reconnecting cannot recover access after membership has been removed.
    h.socket.accepted = False
    await ws.deliveries_stream(h.socket, h.token, str(h.workspace_id), h.tokens)
    assert not h.socket.accepted
    assert h.socket.close_code == 4401


async def test_idle_socket_closes_when_its_actual_jwt_expires(
    stream_harness, monkeypatch
):
    h = stream_harness
    task = await h.start()
    expires_at = h.tokens.decode(h.token).expires_at

    class ExpiredClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return (expires_at + timedelta(seconds=1)).astimezone(tz or UTC)

    # Only advance the JWT verifier's clock: the socket and asyncio timers remain
    # live, and the signed token follows the real expiration-validation path.
    monkeypatch.setattr(jwt.api_jwt, "datetime", ExpiredClock)
    await asyncio.wait_for(task, 1)
    assert h.socket.close_code == 4401
    assert h.outgoing.empty()
    assert h.unsubscribed.is_set()
    assert h.socket.app.state.stream_limits.total == 0


async def test_disconnect_releases_admission_and_subscription(stream_harness):
    h = stream_harness
    task = await h.start()
    assert h.socket.app.state.stream_limits.total == 1
    h.disconnected.set()
    await asyncio.wait_for(task, 1)
    limits = h.socket.app.state.stream_limits
    assert limits.total == 0 and not limits.users and not limits.workspaces
    assert h.unsubscribed.is_set()


async def test_cancelled_stream_waits_for_authorization_cleanup(
    stream_harness, monkeypatch
):
    """An ASGI cancellation must not cancel the DB rollback a second time."""
    h = stream_harness
    authorizing = asyncio.Event()
    released = asyncio.Event()
    resolved = 0

    async def resolve(*_):
        nonlocal resolved
        resolved += 1
        if resolved == 1:
            return h.workspace_id
        authorizing.set()
        try:
            await asyncio.Event().wait()
        finally:
            # A database rollback/close needs async I/O after cancellation.
            await asyncio.sleep(0)
            await asyncio.sleep(0)
            released.set()

    monkeypatch.setattr(ws, "_resolve_workspace", resolve)
    scope = anyio.CancelScope()

    async def run():
        with scope:
            await ws.deliveries_stream(h.socket, h.token, str(h.workspace_id), h.tokens)

    task = asyncio.create_task(run())
    await asyncio.wait_for(authorizing.wait(), 1)
    scope.cancel()
    await asyncio.wait_for(task, 1)
    assert released.is_set(), (
        "Authorization cleanup was interrupted before releasing its connection"
    )
    assert h.unsubscribed.is_set()
    assert h.socket.app.state.stream_limits.total == 0


async def test_user_limit_refuses_before_accept_or_subscribe(stream_harness):
    h = stream_harness
    limits = h.socket.app.state.stream_limits
    for _ in range(8):
        assert limits.acquire(h.user_id, h.workspace_id)
    await ws.deliveries_stream(h.socket, h.token, str(h.workspace_id), h.tokens)
    assert not h.socket.accepted and not h.subscribed.is_set()
    assert h.socket.close_code == 4429
    assert limits.total == 8


def test_workspace_admission_limit_and_released_capacity():
    limits, workspace_id = ws.StreamLimits(), uuid4()
    users = [uuid4() for _ in range(32)]
    for user in users:
        assert limits.acquire(user, workspace_id)
    assert not limits.acquire(uuid4(), workspace_id)
    limits.release(users[0], workspace_id)
    assert limits.acquire(uuid4(), workspace_id)
    assert limits.total == 32


def test_process_admission_limit_bounds_dedicated_pool_usage():
    limits = ws.StreamLimits()
    for _ in range(60):
        assert limits.acquire(uuid4(), uuid4())
    assert not limits.acquire(uuid4(), uuid4())
    assert limits.total == 60


async def test_subscriber_pool_is_separate_and_bounded():
    connection = RedisConnection("redis://127.0.0.1:6379/15")
    try:
        control, subscribers = (
            connection.get_client(),
            connection.get_subscriber_client(),
        )
        assert control is connection.get_client()
        assert subscribers is connection.get_subscriber_client()
        assert control.connection_pool is not subscribers.connection_pool
        assert control.connection_pool.max_connections == 100
        assert subscribers.connection_pool.max_connections == 64
    finally:
        await connection.close()
