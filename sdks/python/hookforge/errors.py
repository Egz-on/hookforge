"""Typed exception hierarchy and the ``{detail, code}`` + status -> exception mapper.

The server returns a uniform error envelope — ``{"detail": ..., "code": ...}`` — where
``code`` is the PascalCase exception class name (e.g. ``EndpointNotFoundError``), or
``ValidationError`` / ``http_<status>`` / ``internal_error``. Callers should
``except NotFoundError`` rather than inspect a raw status code, so this module maps
the HTTP status to a typed exception and carries ``code``/``detail`` on it for the
cases where the specific code matters (Decision #7, faza5 § Errors).

Mapping (mirrors the server's ``_STATUS_BY_EXCEPTION``):

    401 -> AuthenticationError      404 -> NotFoundError        422 -> ApiValidationError
    403 -> PermissionDeniedError    409 -> ConflictError        429 -> RateLimitError
    413 -> PayloadTooLargeError     5xx -> ServerError          else -> APIError

> The 403 exception is named ``PermissionDeniedError`` (not ``PermissionError``) so it
> never shadows the Python builtin. The two server cases that arrive as **400**
> (``MaxFailuresReachedError``, ``EndpointInactiveError``) fall through to the generic
> ``APIError`` carrying ``code`` — inspect ``.code`` to tell them apart.
"""

from __future__ import annotations

from typing import Optional


class HookforgeError(Exception):
    """Base class for every error the SDK raises.

    ``code``/``status_code``/``detail`` are populated for errors that carry a server
    response; they are ``None`` for purely client-side errors (transport failures,
    ``AuthenticationRequiredError``, ``SignatureVerificationError``).
    """

    def __init__(
        self,
        message: str,
        *,
        code: Optional[str] = None,
        status_code: Optional[int] = None,
        detail: Optional[str] = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.status_code = status_code
        self.detail = detail


class APIError(HookforgeError):
    """An error carrying an HTTP response envelope (``status_code`` + ``code``)."""


class AuthenticationError(APIError):
    """401 — invalid/expired credentials, inactive API key, bad token."""


class PermissionDeniedError(APIError):
    """403 — authenticated but not allowed (e.g. inactive user, replay via API key)."""


class NotFoundError(APIError):
    """404 — the resource does not exist (or is not visible to this workspace)."""


class ConflictError(APIError):
    """409 — a state conflict (duplicate, in-use, not replayable)."""


class PayloadTooLargeError(APIError):
    """413 — the request body exceeded the server's limit."""


class ApiValidationError(APIError):
    """422 — the request failed validation (bad field, weak password, ...)."""


class RateLimitError(APIError):
    """429 — throttled. ``retry_after`` is the server's ``Retry-After``, in seconds."""

    def __init__(
        self,
        message: str,
        *,
        code: Optional[str] = None,
        status_code: Optional[int] = None,
        detail: Optional[str] = None,
        retry_after: Optional[float] = None,
    ) -> None:
        super().__init__(message, code=code, status_code=status_code, detail=detail)
        self.retry_after = retry_after


class ServerError(APIError):
    """5xx — the server failed to handle the request."""


class TransportError(HookforgeError):
    """A network-level failure (timeout, connection error) with no HTTP response."""


class AuthenticationRequiredError(HookforgeError):
    """Raised client-side, before any network call, when a JWT-only capability
    (replay, the live stream) is used on an API-key client (faza5 § In-depth E)."""


class SignatureVerificationError(HookforgeError):
    """The webhook signature did not verify: bad signature, malformed header, or a
    timestamp outside the tolerance window (faza5 § Webhook verification)."""


_STATUS_TO_EXCEPTION: dict[int, type[APIError]] = {
    401: AuthenticationError,
    403: PermissionDeniedError,
    404: NotFoundError,
    409: ConflictError,
    413: PayloadTooLargeError,
    422: ApiValidationError,
    429: RateLimitError,
}


def error_from_status(
    status_code: int,
    code: str,
    detail: str,
    *,
    retry_after: Optional[float] = None,
) -> HookforgeError:
    """Build the typed exception for a server error response.

    Dispatch is by status (the server sets a consistent status for each ``code``);
    ``code`` and ``detail`` are always carried so specific cases — including the two
    unmapped-400 codes — remain inspectable.
    """
    message = detail or code or f"HTTP {status_code}"
    if status_code == 429:
        return RateLimitError(
            message,
            code=code,
            status_code=status_code,
            detail=detail,
            retry_after=retry_after,
        )
    exc_cls = _STATUS_TO_EXCEPTION.get(status_code)
    if exc_cls is None:
        exc_cls = ServerError if 500 <= status_code < 600 else APIError
    return exc_cls(message, code=code, status_code=status_code, detail=detail)
