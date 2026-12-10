"""Transport core: one httpx wrapper for both the sync and async clients.

Responsibilities: build the request URL/headers (auth + User-Agent), apply the
timeout, run the retry/backoff policy, and translate error responses into typed
exceptions. Resources build a ``_Request`` and hand it to ``send``; on success they
get the raw ``httpx.Response`` back to parse into a model.

Retry policy (Decision #8, faza5 § In-depth C): retry only **idempotent** requests —
GET/DELETE by HTTP semantics, and ``POST /events/send`` only when the caller passed an
``idempotency_key`` (the server's UK collapses the duplicate). Retries fire on 429
(honoring ``Retry-After``), 5xx, and transport errors, with exponential backoff + full
jitter, bounded by ``max_retries``. Un-keyed sends and ``POST /auth/*`` are never
retried. Credentials are never logged.
"""

from __future__ import annotations

import asyncio
import random
import time
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Mapping, Optional, Union

from urllib.parse import quote

import httpx

from hookforge._version import HOOKFORGE_API_VERSION, __version__
from hookforge.errors import HookforgeError, TransportError, error_from_status


def path_param(value: object) -> str:
    """URL-encode a single path segment.

    Callers interpolate resource ids into request paths; encoding here keeps an id
    containing ``/``, ``..``, ``?``, or ``#`` from rewriting the request target to a
    different route (mirrors the JS SDK's ``encodeURIComponent``). Valid UUIDs — only
    hex and ``-`` — pass through unchanged.
    """
    return quote(str(value), safe="")


def datetime_param(value: datetime, field: str) -> str:
    """Serialize an *aware* datetime to ISO-8601, rejecting a naive one.

    A naive datetime has no single correct meaning (``datetime.now()`` is local,
    ``datetime.utcnow()`` is UTC, a bare ``datetime(2026, 1, 1)`` is ambiguous), and any
    guess would silently shift the value the server stores or filters on. Callers pass a
    timezone-aware datetime or an ISO-8601 string. Used for both query params and
    datetime body fields so the SDK is consistent about naive input.
    """
    if value.tzinfo is None:
        raise ValueError(
            f"{field!r} must be a timezone-aware datetime "
            "(e.g. datetime.now(timezone.utc)) or an ISO-8601 string; a naive datetime "
            "is ambiguous and would shift the value on the server"
        )
    return value.isoformat()


_USER_AGENT = f"hookforge-python/{__version__}"
_IDEMPOTENT_METHODS = frozenset({"GET", "HEAD", "OPTIONS", "DELETE"})
_BASE_BACKOFF = 0.5
_MAX_BACKOFF = 60.0
_MAX_ERROR_DETAIL = 500

# Module-level sleep indirection so tests can neutralize/observe backoff waits.


def _sleep(seconds: float) -> None:
    time.sleep(seconds)


async def _asleep(seconds: float) -> None:
    await asyncio.sleep(seconds)


@dataclass(frozen=True)
class _Request:
    """A resource's intent, resolved against the transport's base URL."""

    method: str
    path: str
    params: Optional[Mapping[str, Any]] = None
    json: Any = None
    # None => infer idempotency from the HTTP method. True/False => override
    # (events.send passes True only when an idempotency_key was supplied).
    idempotent: Optional[bool] = None


def _auth_headers(
    api_key: Optional[str], access_token: Optional[str]
) -> dict[str, str]:
    if access_token:
        return {"Authorization": f"Bearer {access_token}"}
    if api_key:
        return {"Authorization": f"ApiKey {api_key}"}
    return {}


def _clean_params(params: Optional[Mapping[str, Any]]) -> Optional[dict[str, Any]]:
    """Drop None-valued params and serialize datetimes to ISO-8601.

    An *aware* datetime is emitted with its offset (the server gets the exact instant);
    a *naive* datetime is rejected via :func:`datetime_param` rather than guessed.
    """
    if params is None:
        return None
    cleaned: dict[str, Any] = {}
    for key, value in params.items():
        if value is None:
            continue
        if isinstance(value, datetime):
            cleaned[key] = datetime_param(value, key)
        else:
            cleaned[key] = value
    return cleaned


def _is_idempotent(method: str, override: Optional[bool]) -> bool:
    if override is not None:
        return override
    return method.upper() in _IDEMPOTENT_METHODS


def _retryable_status(status_code: int) -> bool:
    return status_code == 429 or 500 <= status_code < 600


def _parse_retry_after(value: Optional[str]) -> Optional[float]:
    """Parse a ``Retry-After`` header (seconds form); ignore the HTTP-date form."""
    if not value:
        return None
    try:
        return max(0.0, float(value))
    except ValueError:
        return None


def _backoff_seconds(attempt: int, retry_after: Optional[float]) -> float:
    if retry_after is not None:
        return min(retry_after, _MAX_BACKOFF)
    ceiling = min(_BASE_BACKOFF * (2**attempt), _MAX_BACKOFF)
    return random.uniform(0, ceiling)  # full jitter


def _error_from_response(response: httpx.Response) -> HookforgeError:
    status_code = response.status_code
    code: Optional[str] = None
    detail: Optional[str] = None
    try:
        body = response.json()
    except ValueError:
        body = None
    if isinstance(body, dict):
        raw_code = body.get("code")
        raw_detail = body.get("detail")
        code = str(raw_code) if raw_code else None
        detail = str(raw_detail) if raw_detail else None
    if not code:
        code = f"http_{status_code}"
    if not detail:
        detail = (response.text or "").strip()[
            :_MAX_ERROR_DETAIL
        ] or f"HTTP {status_code}"
    retry_after = _parse_retry_after(response.headers.get("retry-after"))
    return error_from_status(status_code, code, detail, retry_after=retry_after)


class _BaseTransport:
    def __init__(
        self,
        *,
        base_url: str,
        api_key: Optional[str] = None,
        access_token: Optional[str] = None,
        workspace_id: Optional[str] = None,
        max_retries: int = 3,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._max_retries = max(0, max_retries)
        self._access_token = access_token
        self.workspace_id = workspace_id
        self._headers = {
            "User-Agent": _USER_AGENT,
            **_auth_headers(api_key, access_token),
            **({"X-Workspace-Id": workspace_id} if workspace_id is not None else {}),
        }

    @property
    def base_url(self) -> str:
        return self._base_url

    @property
    def access_token(self) -> Optional[str]:
        return self._access_token

    @property
    def is_user_auth(self) -> bool:
        """True for a JWT (access-token) client — the auth mode that unlocks replay
        and the live stream. API-key clients are False."""
        return self._access_token is not None

    def _url(self, path: str) -> str:
        return f"{self._base_url}/api/{HOOKFORGE_API_VERSION}{path}"


class _Transport(_BaseTransport):
    """Synchronous transport wrapping ``httpx.Client``."""

    def __init__(
        self,
        *,
        base_url: str,
        api_key: Optional[str] = None,
        access_token: Optional[str] = None,
        workspace_id: Optional[str] = None,
        timeout: float = 30.0,
        max_retries: int = 3,
        client: Optional[httpx.Client] = None,
    ) -> None:
        super().__init__(
            base_url=base_url,
            api_key=api_key,
            access_token=access_token,
            workspace_id=workspace_id,
            max_retries=max_retries,
        )
        # An injected client is the caller's to configure and to own: we neither apply
        # ``timeout``/``follow_redirects`` to it nor close it. ``timeout`` and redirect
        # following are set on the client we build (redirects on so a 3xx from a
        # proxy/LB isn't handed back as a bogus success).
        self._owns_client = client is None
        self._client = (
            client
            if client is not None
            else httpx.Client(timeout=timeout, follow_redirects=True)
        )

    def send(self, request: _Request) -> httpx.Response:
        url = self._url(request.path)
        idempotent = _is_idempotent(request.method, request.idempotent)
        params = _clean_params(request.params)
        attempt = 0
        while True:
            try:
                response = self._client.request(
                    request.method,
                    url,
                    params=params,
                    json=request.json,
                    headers=self._headers,
                )
            except httpx.TransportError as exc:
                if idempotent and attempt < self._max_retries:
                    _sleep(_backoff_seconds(attempt, None))
                    attempt += 1
                    continue
                raise TransportError(f"transport error: {exc}") from exc
            if response.status_code < 400:
                return response
            if (
                idempotent
                and attempt < self._max_retries
                and _retryable_status(response.status_code)
            ):
                retry_after = _parse_retry_after(response.headers.get("retry-after"))
                _sleep(_backoff_seconds(attempt, retry_after))
                attempt += 1
                continue
            raise _error_from_response(response)

    def close(self) -> None:
        if self._owns_client:
            self._client.close()

    def __enter__(self) -> _Transport:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()


class _AsyncTransport(_BaseTransport):
    """Asynchronous transport wrapping ``httpx.AsyncClient``."""

    def __init__(
        self,
        *,
        base_url: str,
        api_key: Optional[str] = None,
        access_token: Optional[str] = None,
        workspace_id: Optional[str] = None,
        timeout: float = 30.0,
        max_retries: int = 3,
        client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        super().__init__(
            base_url=base_url,
            api_key=api_key,
            access_token=access_token,
            workspace_id=workspace_id,
            max_retries=max_retries,
        )
        # An injected client is the caller's to configure and to own: we neither apply
        # ``timeout``/``follow_redirects`` to it nor close it. ``timeout`` and redirect
        # following are set on the client we build (redirects on so a 3xx from a
        # proxy/LB isn't handed back as a bogus success).
        self._owns_client = client is None
        self._client = (
            client
            if client is not None
            else httpx.AsyncClient(timeout=timeout, follow_redirects=True)
        )

    async def send(self, request: _Request) -> httpx.Response:
        url = self._url(request.path)
        idempotent = _is_idempotent(request.method, request.idempotent)
        params = _clean_params(request.params)
        attempt = 0
        while True:
            try:
                response = await self._client.request(
                    request.method,
                    url,
                    params=params,
                    json=request.json,
                    headers=self._headers,
                )
            except httpx.TransportError as exc:
                if idempotent and attempt < self._max_retries:
                    await _asleep(_backoff_seconds(attempt, None))
                    attempt += 1
                    continue
                raise TransportError(f"transport error: {exc}") from exc
            if response.status_code < 400:
                return response
            if (
                idempotent
                and attempt < self._max_retries
                and _retryable_status(response.status_code)
            ):
                retry_after = _parse_retry_after(response.headers.get("retry-after"))
                await _asleep(_backoff_seconds(attempt, retry_after))
                attempt += 1
                continue
            raise _error_from_response(response)

    async def aclose(self) -> None:
        if self._owns_client:
            await self._client.aclose()

    async def __aenter__(self) -> _AsyncTransport:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.aclose()


AnyTransport = Union[_Transport, _AsyncTransport]
