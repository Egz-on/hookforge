"""WebSocket route for the live delivery stream.

Auth happens BEFORE `accept()`: a browser can't set an Authorization header on the WS
handshake, so a short-lived access token rides the `?token=` query param. It is
validated with the same token service as HTTP; a bad token closes with 4401 and never
subscribes. Isolation is structural — the socket only ever subscribes to
`ws:deliveries:{its own workspace_id}`, derived server-side from the validated token.

The WS contract is documented here (OpenAPI 3.0 has no WebSocket support):
  connect: GET /ws/deliveries?token=<access_jwt>
  server -> client messages (JSON): {"delivery_id","endpoint_id","status","latency_ms","error"}
    status in {success, failed, dead_letter}; latency_ms is the measured time to the
    outcome; error is a short reason (e.g. "http_500", "transport_error") or null.
"""

from __future__ import annotations

import asyncio
import contextlib
from uuid import UUID
from collections.abc import Awaitable, Callable
from collections import Counter

import anyio
from fastapi import APIRouter, Depends, Query, WebSocket

from application.exceptions import TokenError
from application.ports.token_service import TokenService
from infrastructure.database.connection import Database, RedisConnection
from infrastructure.database.repositories.sqlalchemy_workspace_member_repository import (
    SqlAlchemyWorkspaceMemberRepository,
)
from infrastructure.realtime.redis_delivery_subscriber import RedisDeliverySubscriber
from presentation.dependencies.auth import resolve_active_membership
from presentation.dependencies.providers import get_token_service

router = APIRouter()

# App-defined close code used before accept() for an auth failure (4000-4999 range).
_WS_UNAUTHORIZED = 4401


async def _resolve_workspace(
    websocket: WebSocket, token: str, tokens: TokenService, workspace_id: str | None
) -> UUID | None:
    """Validate the access token and resolve+VERIFY the caller's workspace, else None.

    Mirrors the HTTP `get_current_workspace` membership boundary: an explicit
    `?workspace_id=` is honoured only if the caller is a member of it; otherwise the
    single-membership default applies (back-compat). Zero, ambiguous, malformed, or
    foreign -> None -> the handshake closes 4401 before subscribing to any stream.
    """
    try:
        claims = tokens.decode(token)
    except TokenError:
        return None
    if claims.token_type != "access":
        return None
    # Short-lived session just for the auth lookup — not held for the connection.
    db: Database = websocket.app.state.db
    async with db.session_scope() as session:
        members = SqlAlchemyWorkspaceMemberRepository(session)
        # Same verified-membership primitive the HTTP dependency uses; the WS transport
        # maps "unresolved" (None) to a 4401 close instead of a 404/400.
        member = await resolve_active_membership(members, claims.user_id, workspace_id)
    return member.workspace_id if member is not None else None


async def _forward(
    subscriber: RedisDeliverySubscriber,
    websocket: WebSocket,
    authorize: Callable[[], Awaitable[bool]],
) -> None:
    async for event in subscriber.events():
        # Check at the disclosure point, not only on a timer. A queued event after
        # membership removal must not reach an already connected former member.
        if not await authorize():
            await websocket.close(code=_WS_UNAUTHORIZED)
            return
        await websocket.send_text(event)


_REVALIDATION_INTERVAL_SECONDS = 5.0


async def _revalidate(
    websocket: WebSocket, authorize: Callable[[], Awaitable[bool]]
) -> None:
    while True:
        await asyncio.sleep(_REVALIDATION_INTERVAL_SECONDS)
        if not await authorize():
            await websocket.close(code=_WS_UNAUTHORIZED)
            return


class StreamLimits:
    """Per-process admission; no awaits between the check and counter update.

    Total admission also stays below the dedicated subscriber pool size. Limits
    bound the resource cost even when an actor owns many accounts/workspaces.
    """

    def __init__(self) -> None:
        self.users: Counter[UUID] = Counter()
        self.workspaces: Counter[UUID] = Counter()
        self.total = 0

    def acquire(self, user_id: UUID, workspace_id: UUID) -> bool:
        if (
            self.total >= 60
            or self.users[user_id] >= 8
            or self.workspaces[workspace_id] >= 32
        ):
            return False
        self.users[user_id] += 1
        self.workspaces[workspace_id] += 1
        self.total += 1
        return True

    def release(self, user_id: UUID, workspace_id: UUID) -> None:
        self.users[user_id] -= 1
        self.workspaces[workspace_id] -= 1
        self.total -= 1
        if not self.users[user_id]:
            del self.users[user_id]
        if not self.workspaces[workspace_id]:
            del self.workspaces[workspace_id]


async def _drain(websocket: WebSocket) -> None:
    # Block until the client disconnects; inbound frames are ignored. This is what
    # lets us notice a disconnect even when no events are flowing.
    while True:
        await websocket.receive_text()


# Comfortably under the dashboard's 45s frame-silence watchdog, with room for a
# missed beat.
_HEARTBEAT_INTERVAL_SECONDS = 20.0


async def _heartbeat(websocket: WebSocket) -> None:
    """An application-level sign of life on an otherwise quiet stream.

    The dashboard client detects half-open sockets by watching for *frame*
    silence — protocol-level ping/pong never reaches browser JavaScript, so
    without this a workspace with no delivery traffic is indistinguishable from
    a dead connection, and the client would tear down and redial a perfectly
    healthy socket on every silence deadline (a reconnect-and-reconcile cycle
    per idle dashboard, forever). The frame deliberately does not parse as a
    delivery event: the client rearms its watchdog on any frame, then drops
    what its schema does not recognise.
    """
    while True:
        await asyncio.sleep(_HEARTBEAT_INTERVAL_SECONDS)
        await websocket.send_text('{"type": "heartbeat"}')


@router.websocket("/ws/deliveries")
async def deliveries_stream(
    websocket: WebSocket,
    token: str = Query(...),
    workspace_id: str | None = Query(default=None),
    tokens: TokenService = Depends(get_token_service),
) -> None:
    resolved = await _resolve_workspace(websocket, token, tokens, workspace_id)
    if resolved is None:
        await websocket.close(code=_WS_UNAUTHORIZED)  # before accept — never subscribes
        return

    # Decoding is repeated in authorize(), so the original JWT expiry bounds the
    # lifetime even if the client continues sending frames or receiving heartbeats.
    try:
        user_id = tokens.decode(token).user_id
    except TokenError:
        await websocket.close(code=_WS_UNAUTHORIZED)
        return
    if not hasattr(websocket.app.state, "stream_limits"):
        websocket.app.state.stream_limits = StreamLimits()
    limits: StreamLimits = websocket.app.state.stream_limits
    if not limits.acquire(user_id, resolved):
        await websocket.close(code=4429)
        return

    async def authorize() -> bool:
        return (
            await _resolve_workspace(websocket, token, tokens, str(resolved))
            == resolved
        )

    try:
        await websocket.accept()
        redis_conn: RedisConnection = websocket.app.state.redis
        subscriber = RedisDeliverySubscriber(
            redis_conn.get_subscriber_client(), resolved
        )
        tasks: list[asyncio.Task[None]] = []
        try:
            await subscriber.subscribe()
            tasks = [
                asyncio.create_task(_forward(subscriber, websocket, authorize)),
                asyncio.create_task(_drain(websocket)),
                asyncio.create_task(_heartbeat(websocket)),
                asyncio.create_task(_revalidate(websocket, authorize)),
            ]
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            # ASGI servers can cancel the surrounding AnyIO scope on disconnect.
            # Repeated cancellation while joining an authorization task can abort
            # its database rollback/close. Finish joins and the Redis release before
            # freeing admission, even when the request itself was cancelled.
            with anyio.CancelScope(shield=True):
                for task in tasks:
                    task.cancel()
                for task in tasks:
                    with contextlib.suppress(BaseException):
                        await task
                await subscriber.close()
    finally:
        limits.release(user_id, resolved)
