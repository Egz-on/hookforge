"""ASGI middleware — cross-cutting request guards.

`BodySizeLimitMiddleware` rejects oversized request bodies before they are
buffered/parsed. The event payload is an unbounded `dict` that gets copied
several times (parse -> re-serialize for validation -> JSONB), so an unbounded
body is a memory-amplification DoS. Pure ASGI (not BaseHTTPMiddleware) so it
never buffers the body itself.
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable, MutableMapping
from typing import Any

from infrastructure.config.settings import SecuritySettings
from infrastructure.observability.logging import request_id_ctx
from infrastructure.observability.metrics import api_requests_total

_Scope = MutableMapping[str, Any]
_Message = MutableMapping[str, Any]
_Receive = Callable[[], Awaitable[_Message]]
_Send = Callable[[_Message], Awaitable[None]]


def security_headers(security: SecuritySettings) -> dict[str, str]:
    """The full set of hardening response headers (CSP included), lowercased.

    Shared by `SecurityHeadersMiddleware` (which stamps every routed response) and the
    unhandled-500 handler (whose response is emitted OUTSIDE the middleware stack by
    Starlette's ServerErrorMiddleware, so it must set these itself).
    """
    headers = {
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "x-frame-options": "DENY",
        "content-security-policy": security.csp,
    }
    if security.hsts_enabled:
        value = f"max-age={security.hsts_max_age}"
        if security.hsts_include_subdomains:
            value += "; includeSubDomains"
        headers["strict-transport-security"] = value
    return headers


_TOO_LARGE_BODY = b'{"detail":"Request body too large","code":"RequestEntityTooLarge"}'

_REQUEST_ID_HEADER = b"x-request-id"

# Bounded allow-list for the `method` metric label; anything else buckets to "other".
_KNOWN_METHODS = frozenset(
    {"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT"}
)

# Accepted shape of an inbound X-Request-Id: long enough for a UUID/trace id, short
# enough to stay bounded, and printable-ASCII-safe so it can't inject into a log line.
_REQUEST_ID_MAX_LEN = 128
_REQUEST_ID_ALLOWED = frozenset(
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_."
)


def _is_valid_request_id(value: str) -> bool:
    return (
        bool(value)
        and len(value) <= _REQUEST_ID_MAX_LEN
        and _REQUEST_ID_ALLOWED.issuperset(value)
    )


class RequestIdMiddleware:
    """Pure-ASGI request-id correlation.

    Honours an inbound `X-Request-Id` (so a value assigned by the ingress carries
    through), else mints one; stores it in `request_id_ctx` for the log processor, and
    echoes it back on the response so a client can correlate too.
    """

    def __init__(self, app: Callable[..., Awaitable[None]]) -> None:
        self._app = app

    async def __call__(self, scope: _Scope, receive: _Receive, send: _Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return

        incoming = ""
        for name, value in scope["headers"]:
            if name == _REQUEST_ID_HEADER:
                incoming = value.decode("latin-1")
                break
        # An inbound id is honoured only if it is SANE: bounded length and a conservative
        # charset. It is echoed back, injected into every log line, and forwarded on the
        # Celery message, so an unvalidated value lets a caller bloat those or smuggle
        # control characters into logs. Anything else is replaced with a fresh id.
        request_id = incoming if _is_valid_request_id(incoming) else uuid.uuid4().hex
        token = request_id_ctx.set(request_id)

        async def send_wrapper(message: _Message) -> None:
            if message["type"] == "http.response.start":
                message.setdefault("headers", []).append(
                    (_REQUEST_ID_HEADER, request_id.encode("latin-1"))
                )
            await send(message)

        try:
            await self._app(scope, receive, send_wrapper)
        finally:
            request_id_ctx.reset(token)


class MetricsMiddleware:
    """Pure-ASGI Prometheus recorder for `api_requests_total{method,path,status}`.

    The `path` label is the matched ROUTE TEMPLATE (e.g. `/api/v1/workspaces/{id}/…`),
    never the concrete path — otherwise every workspace id would be a distinct label
    (a cardinality bomb + cross-tenant leak). Unmatched requests are bucketed as
    `unmatched`. No `workspace_id` label anywhere (faza6 §K).
    """

    def __init__(self, app: Callable[..., Awaitable[None]]) -> None:
        self._app = app

    async def __call__(self, scope: _Scope, receive: _Receive, send: _Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return

        status_code = 500

        async def send_wrapper(message: _Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
            await send(message)

        try:
            await self._app(scope, receive, send_wrapper)
        finally:
            # `scope["route"]` is set by Starlette's router (the app runs inside this
            # middleware and mutates the shared scope); fall back to `unmatched` on a 404.
            route = scope.get("route")
            path = getattr(route, "path", None) or "unmatched"
            # `method` is bucketed for the same reason `path` is: it comes straight off
            # the wire, and the h11 parser accepts ANY RFC 7230 token as a method. Left
            # raw, an unauthenticated client can mint a new permanent child series per
            # request (prometheus_client never evicts children), growing RSS and the
            # /metrics payload without bound.
            method = scope["method"] if scope["method"] in _KNOWN_METHODS else "other"
            api_requests_total.labels(
                method=method, path=path, status=str(status_code)
            ).inc()


class SecurityHeadersMiddleware:
    """Pure-ASGI security response headers on every ROUTED HTTP response.

    Sets `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, optional HSTS,
    and a strict `Content-Security-Policy`. The CSP is skipped for the interactive docs
    (`/docs`, `/redoc`) because Swagger/ReDoc load scripts/styles a `default-src 'none'`
    policy would block; every other response (JSON API, health, handled errors, 413) gets
    it. Headers are only added when absent, so a handler that sets its own is not clobbered.

    NOTE: a genuine unhandled 500 is emitted by Starlette's ServerErrorMiddleware, which
    sits OUTSIDE this middleware, so its response never passes through here — the
    unhandled-exception handler stamps `security_headers()` itself to cover that path.
    """

    _CSP_HEADER = b"content-security-policy"
    _CSP_EXEMPT_PREFIXES = ("/docs", "/redoc")

    def __init__(
        self, app: Callable[..., Awaitable[None]], *, security: SecuritySettings
    ) -> None:
        self._app = app
        headers = security_headers(security)
        csp = headers.pop("content-security-policy")
        self._csp = csp.encode("latin-1")
        self._always = [
            (name.encode("latin-1"), value.encode("latin-1"))
            for name, value in headers.items()
        ]

    async def __call__(self, scope: _Scope, receive: _Receive, send: _Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return

        path: str = scope.get("path", "")
        # Exempt the docs roots and their sub-paths (e.g. /docs/oauth2-redirect) but NOT
        # an unrelated route that merely shares the prefix (/docs-internal, /redocs): a
        # bare startswith would silently drop the CSP from those.
        add_csp = not any(
            path == prefix or path.startswith(prefix + "/")
            for prefix in self._CSP_EXEMPT_PREFIXES
        )

        async def send_wrapper(message: _Message) -> None:
            if message["type"] == "http.response.start":
                headers = message.setdefault("headers", [])
                present = {name.lower() for name, _ in headers}
                for name, value in self._always:
                    if name not in present:
                        headers.append((name, value))
                if add_csp and self._CSP_HEADER not in present:
                    headers.append((self._CSP_HEADER, self._csp))
            await send(message)

        await self._app(scope, receive, send_wrapper)


class BodySizeLimitMiddleware:
    def __init__(self, app: Callable[..., Awaitable[None]], max_bytes: int) -> None:
        self._app = app
        self._max_bytes = max_bytes

    async def __call__(self, scope: _Scope, receive: _Receive, send: _Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return

        # Fast path: a declared Content-Length over the limit is rejected without
        # reading a single body byte.
        for name, value in scope["headers"]:
            if name == b"content-length":
                try:
                    if int(value) > self._max_bytes:
                        await self._reject(send)
                        return
                except ValueError:
                    pass
                break

        # Slow path (chunked / absent or lying Content-Length): count streamed
        # bytes and cut the stream off if it overruns. Starlette surfaces the
        # truncated stream as a client-disconnect, aborting the request — memory
        # stays bounded either way.
        received = 0

        async def limited_receive() -> _Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self._max_bytes:
                    return {"type": "http.disconnect"}
            return message

        await self._app(scope, limited_receive, send)

    async def _reject(self, send: _Send) -> None:
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(_TOO_LARGE_BODY)).encode()),
                ],
            }
        )
        await send({"type": "http.response.body", "body": _TOO_LARGE_BODY})
