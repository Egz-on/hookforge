"""Central exception -> HTTP translation.

Routers and use cases raise domain/application exceptions; the mapping to status
codes lives here in one place, so handlers stay transport-free. Every response
uses the uniform `{detail, code}` shape (see `schemas.common.ErrorResponse`).
"""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from infrastructure.config.settings import get_settings
from presentation.middleware import security_headers

from application.exceptions import (
    ApplicationError,
    EmailDeliveryError,
    ExpiredTokenError,
    InvalidTokenError,
    RevokedTokenError,
)
from domain.exceptions.domain_exceptions import (
    AlertRuleNotFoundError,
    ApiKeyExpiredError,
    ApiKeyInactiveError,
    ApiKeyNotFoundError,
    CannotRemoveOwnerError,
    DeliveryNotReplayableError,
    DuplicateIdempotencyKeyError,
    DuplicateWorkspaceMemberError,
    EndpointInUseError,
    AlertRuleInUseError,
    EndpointNotFoundError,
    HookforgeError,
    InsufficientRoleError,
    InvalidAlertChannelError,
    InvalidAlertDestinationError,
    InvalidCredentialsError,
    InvalidEmailError,
    InvalidEndpointURLError,
    InvalidEventPayloadError,
    InvalidEventTypeError,
    InvalidRoleError,
    InvitationExpiredError,
    InvitationNotFoundError,
    MessageDeliveryNotFoundError,
    NotAMemberError,
    ReplayJobNotFoundError,
    UnsafeWebhookURLError,
    UnapprovedAlertDestinationError,
    UserAlreadyExistsError,
    UserInactiveError,
    WeakPasswordError,
    WorkspaceMemberNotFoundError,
    WorkspaceQuotaExceededError,
)

_logger = logging.getLogger("hookforge")

# Domain/application exception -> HTTP status. Subclasses resolve via MRO;
# anything unmapped falls back to 400 (see `_status_for`).
_STATUS_BY_EXCEPTION: dict[type[Exception], int] = {
    WorkspaceQuotaExceededError: status.HTTP_409_CONFLICT,
    InvalidEmailError: status.HTTP_422_UNPROCESSABLE_CONTENT,
    WeakPasswordError: status.HTTP_422_UNPROCESSABLE_CONTENT,
    UserAlreadyExistsError: status.HTTP_409_CONFLICT,
    InvalidCredentialsError: status.HTTP_401_UNAUTHORIZED,
    InvalidTokenError: status.HTTP_401_UNAUTHORIZED,
    ExpiredTokenError: status.HTTP_401_UNAUTHORIZED,
    RevokedTokenError: status.HTTP_401_UNAUTHORIZED,
    ApiKeyInactiveError: status.HTTP_401_UNAUTHORIZED,
    ApiKeyExpiredError: status.HTTP_401_UNAUTHORIZED,
    UserInactiveError: status.HTTP_403_FORBIDDEN,
    ApiKeyNotFoundError: status.HTTP_404_NOT_FOUND,
    # Phase 3 — webhook engine
    InvalidEventTypeError: status.HTTP_422_UNPROCESSABLE_CONTENT,
    InvalidEndpointURLError: status.HTTP_422_UNPROCESSABLE_CONTENT,
    UnsafeWebhookURLError: status.HTTP_422_UNPROCESSABLE_CONTENT,
    InvalidEventPayloadError: status.HTTP_422_UNPROCESSABLE_CONTENT,
    EndpointNotFoundError: status.HTTP_404_NOT_FOUND,
    MessageDeliveryNotFoundError: status.HTTP_404_NOT_FOUND,
    EndpointInUseError: status.HTTP_409_CONFLICT,
    AlertRuleInUseError: status.HTTP_409_CONFLICT,
    # Normally caught inside DispatchEvent (returns the race winner); if it ever
    # escapes, a conflict is the honest code, not a generic 400.
    DuplicateIdempotencyKeyError: status.HTTP_409_CONFLICT,
    # Phase 4 — alerts / analytics / replay
    AlertRuleNotFoundError: status.HTTP_404_NOT_FOUND,
    ReplayJobNotFoundError: status.HTTP_404_NOT_FOUND,
    InvalidAlertChannelError: status.HTTP_422_UNPROCESSABLE_CONTENT,
    InvalidAlertDestinationError: status.HTTP_422_UNPROCESSABLE_CONTENT,
    UnapprovedAlertDestinationError: status.HTTP_422_UNPROCESSABLE_CONTENT,
    DeliveryNotReplayableError: status.HTTP_409_CONFLICT,
    # Phase 6 — membership / RBAC / invitations. A non-member is 404 (never 403):
    # anti-enumeration, so a caller can't learn a foreign workspace exists. 403 is
    # reserved for a *member* who lacks the *role*.
    NotAMemberError: status.HTTP_404_NOT_FOUND,
    InsufficientRoleError: status.HTTP_403_FORBIDDEN,
    WorkspaceMemberNotFoundError: status.HTTP_404_NOT_FOUND,
    DuplicateWorkspaceMemberError: status.HTTP_409_CONFLICT,
    CannotRemoveOwnerError: status.HTTP_409_CONFLICT,
    InvitationNotFoundError: status.HTTP_404_NOT_FOUND,
    InvitationExpiredError: status.HTTP_410_GONE,
    InvalidRoleError: status.HTTP_422_UNPROCESSABLE_CONTENT,
    # Mail transport down or unconfigured (e.g. SMTP_HOST left at localhost). The
    # request's transaction rolls back, so nothing half-exists; 503 tells the client
    # it is the service, not their input. The detail is the exception's fixed,
    # client-safe sentence — never host, port or the server's reply.
    EmailDeliveryError: status.HTTP_503_SERVICE_UNAVAILABLE,
}


def _status_for(exc: Exception) -> int:
    for cls in type(exc).__mro__:
        if cls in _STATUS_BY_EXCEPTION:
            return _STATUS_BY_EXCEPTION[cls]
    return status.HTTP_400_BAD_REQUEST


async def _domain_error_handler(request: Request, exc: Exception) -> JSONResponse:
    return JSONResponse(
        status_code=_status_for(exc),
        content={"detail": str(exc), "code": type(exc).__name__},
    )


async def _validation_handler(request: Request, exc: Exception) -> JSONResponse:
    errors = exc.errors() if isinstance(exc, RequestValidationError) else []
    detail = (
        "; ".join(f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in errors)
        or "Validation error"
    )
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content={"detail": detail, "code": "ValidationError"},
    )


async def _unhandled_exception_handler(
    request: Request, exc: Exception
) -> JSONResponse:
    # Log the real error server-side; never leak `str(exc)` / traceback to clients.
    _logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    # This handler runs in Starlette's ServerErrorMiddleware, OUTSIDE
    # SecurityHeadersMiddleware, so a 500 would otherwise ship no security headers —
    # stamp them here so every response class is covered.
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "Internal server error", "code": "internal_error"},
        headers=security_headers(get_settings().security),
    )


async def _http_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    # Starlette only routes StarletteHTTPException here; guard (not assert, which
    # `python -O` strips) and fall back to the generic handler for anything else.
    if not isinstance(exc, StarletteHTTPException):
        return await _unhandled_exception_handler(request, exc)
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail, "code": f"http_{exc.status_code}"},
        headers=exc.headers,  # preserve Retry-After / WWW-Authenticate
    )


def register_exception_handlers(app: FastAPI) -> None:
    """Attach all handlers to the app (call once at startup).

    Handlers are registered on the base classes: Starlette resolves the raised
    exception via its MRO, so every domain/application error reaches
    `_domain_error_handler` and any UNMAPPED subclass still returns a clean 400
    `{detail, code}` instead of a raw 500.
    """
    app.add_exception_handler(HookforgeError, _domain_error_handler)
    app.add_exception_handler(ApplicationError, _domain_error_handler)
    app.add_exception_handler(RequestValidationError, _validation_handler)
    app.add_exception_handler(StarletteHTTPException, _http_exception_handler)
    app.add_exception_handler(Exception, _unhandled_exception_handler)
