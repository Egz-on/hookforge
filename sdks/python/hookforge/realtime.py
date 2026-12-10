"""Optional realtime delivery stream over ``/ws/deliveries`` (JWT-gated).

Behind the ``realtime`` extra (``pip install hookforge[realtime]``, which adds
``websockets``). A browser can't set an Authorization header on a WS handshake, so the
short-lived **access** token rides the ``?token=`` query param; the server closes with
``4401`` on a bad/non-access token (faza4 ws route, faza5 § In-depth E). Only exposed on
``AsyncHookforge.deliveries.stream()``.
"""

from __future__ import annotations

import json
from typing import Any, AsyncIterator, Optional
from urllib.parse import urlencode

from hookforge._transport import _AsyncTransport
from hookforge.errors import (
    AuthenticationError,
    AuthenticationRequiredError,
    TransportError,
)

# Server's app-defined close code for a WS auth failure (before accept()).
_WS_UNAUTHORIZED = 4401
# Normal (non-error) WebSocket close codes — a clean end of stream.
_WS_NORMAL_CLOSES = frozenset({1000, 1001})

_STREAM_REQUIRES_JWT = (
    "the live delivery stream requires JWT (access_token) auth, not an API key"
)
_REALTIME_EXTRA_MISSING = (
    "the realtime stream requires the optional extra: pip install hookforge[realtime]"
)


def _ws_url(base_url: str, token: str, workspace_id: Optional[str] = None) -> str:
    """Derive the ws(s) URL for the stream. The WS route has no ``/api/v1`` prefix."""
    if base_url.startswith("https://"):
        origin = "wss://" + base_url[len("https://") :]
    elif base_url.startswith("http://"):
        origin = "ws://" + base_url[len("http://") :]
    else:
        origin = base_url  # already ws:// or wss://
    params = {"token": token}
    if workspace_id is not None:
        params["workspace_id"] = workspace_id
    return f"{origin.rstrip('/')}/ws/deliveries?{urlencode(params)}"


async def stream_deliveries(
    transport: _AsyncTransport,
) -> AsyncIterator[dict[str, Any]]:
    """Yield live delivery events as parsed dicts until the connection closes."""
    token = transport.access_token
    if token is None:
        raise AuthenticationRequiredError(_STREAM_REQUIRES_JWT)
    try:
        import websockets
        from websockets.exceptions import ConnectionClosed, InvalidHandshake
    except ImportError as exc:  # pragma: no cover - depends on optional extra
        raise ImportError(_REALTIME_EXTRA_MISSING) from exc

    url = _ws_url(transport.base_url, token, transport.workspace_id)
    try:
        async with websockets.connect(url) as socket:
            async for message in socket:
                if isinstance(message, bytes):
                    message = message.decode("utf-8")
                yield json.loads(message)
    except InvalidHandshake as exc:
        # The server rejects a bad/non-access token by closing *before* accept(), which
        # ASGI servers (uvicorn) deliver as an HTTP 403 handshake rejection — the client
        # never sees close code 4401. `websockets` raises InvalidStatus (>=13) /
        # InvalidStatusCode (<13), both InvalidHandshake, exposing the status either on
        # `.response.status_code` or `.status_code`.
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status is None:
            status = getattr(exc, "status_code", None)
        if status in (401, 403):
            raise AuthenticationError(
                "websocket authentication failed (handshake rejected)",
                code=f"http_{status}",
                status_code=status,
            ) from exc
        raise TransportError(f"websocket handshake failed (HTTP {status})") from exc
    except ConnectionClosed as exc:
        # Read the close code defensively: `websockets` >=13 deprecated `.code` in
        # favor of the received Close frame at `.rcvd.code`. This branch handles the
        # accept-then-close path (kept for servers that close 4401 post-accept).
        close_code = getattr(exc, "code", None)
        if close_code is None:
            close_code = getattr(getattr(exc, "rcvd", None), "code", None)
        if close_code == _WS_UNAUTHORIZED:
            raise AuthenticationError(
                "websocket authentication failed (close 4401)",
                code="http_4401",
                status_code=_WS_UNAUTHORIZED,
            ) from exc
        if close_code in _WS_NORMAL_CLOSES or close_code is None:
            return  # clean end of stream
        # Abnormal close (1006 lost, 1011 server error, …): surface it so the consumer
        # can distinguish a dropped stream from an intentional shutdown and reconnect.
        raise TransportError(
            f"websocket closed abnormally (code {close_code})"
        ) from exc
