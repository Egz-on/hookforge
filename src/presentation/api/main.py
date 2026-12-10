"""FastAPI application entry point.

The `lifespan` is the composition root for process-wide resources: it builds the
Database engine and Redis client at startup (NOT at import) and disposes them on
shutdown. Request-scoped wiring lives in `presentation.dependencies`.
"""

from __future__ import annotations

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request, Response
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from sqlalchemy import text

from infrastructure.config.settings import get_settings
from infrastructure.database.connection import Database, RedisConnection
from infrastructure.observability.logging import configure_logging
from infrastructure.observability.metrics import registry as _metrics_registry
from infrastructure.observability.sentry import init_sentry
from presentation.api.v1.routers.alerts import router as alerts_router
from presentation.api.v1.routers.analytics import router as analytics_router
from presentation.api.v1.routers.api_keys import router as api_keys_router
from presentation.api.v1.routers.audit import router as audit_router
from presentation.api.v1.routers.auth import router as auth_router
from presentation.api.v1.routers.deliveries import router as deliveries_router
from presentation.api.v1.routers.endpoints import router as endpoints_router
from presentation.api.v1.routers.invitations import router as invitations_router
from presentation.api.v1.routers.members import router as members_router
from presentation.api.v1.routers.webhooks import router as webhooks_router
from presentation.api.v1.routers.workspaces import router as workspaces_router
from presentation.api.v1.routers.ws import router as ws_router
from presentation.dependencies.workspace_rate_limit import workspace_write_rate_limit
from presentation.exception_handlers import register_exception_handlers
from presentation.middleware import (
    BodySizeLimitMiddleware,
    MetricsMiddleware,
    RequestIdMiddleware,
    SecurityHeadersMiddleware,
)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    settings = get_settings()
    # Observability bootstrap first, so startup itself is logged/captured.
    configure_logging(settings.logging)
    init_sentry(settings.sentry)
    db = Database()
    try:
        redis_connection = RedisConnection()
    except BaseException:
        await db.close()  # don't leak the engine if the second resource fails
        raise
    app.state.db = db
    app.state.redis = redis_connection
    try:
        yield
    finally:
        # Close both even if the first close raises.
        try:
            await db.close()
        finally:
            await redis_connection.close()


# ---------------------------------------------------------------------------
# OpenAPI document metadata (Phase 5, § OpenAPI contract).
#
# This block is metadata *only*: it enriches the description of the API so the
# exported `openapi.json` produces clean SDK codegen and a usable Postman
# collection. It changes no route, request/response schema, status code, auth
# rule, or database object — the sole `src/` edit the SDK phase is allowed to
# make (faza5 § In-depth F).
# ---------------------------------------------------------------------------

_API_DESCRIPTION = """\
**Hookforge** is an open-source, self-hosted webhook delivery platform. Register
endpoints, send events, and Hookforge signs, delivers, retries, and logs every
webhook — HMAC-SHA256 signatures, exponential-backoff retries, a dead-letter
queue, and full delivery analytics.

## Authentication

Most routes accept **either** credential:

- **API key** — `Authorization: ApiKey hf_live_…` (machine integrations).
- **JWT** — `Authorization: Bearer <access_token>` from `POST /api/v1/auth/login`.

Two capabilities require a *user* identity and therefore a JWT, rejecting API
keys with `403`: replaying a delivery (`POST /api/v1/deliveries/{id}/replay`) and
the live delivery stream (`GET /ws/deliveries`).

## Errors

Every error uses a uniform envelope — `{"detail": "...", "code": "..."}` — where
`code` is a stable, machine-readable identifier that the official SDKs map to
typed exceptions.
"""

# Documented server URLs. Kept as a deterministic literal (not derived from
# runtime settings) so the exported `openapi.json` is byte-stable across
# machines and the CI drift check stays reliable. Self-hosters point clients at
# their own host via the SDK `base_url` / Postman `{{base_url}}`.
_SERVERS = [
    {
        "url": "https://api.hookforge.example.com",
        "description": "Production (replace with your self-hosted host)",
    },
    {"url": "http://localhost:8000", "description": "Local development"},
]

# One entry per tag already used by the routers (webhooks == the events surface).
# Order controls the display order in the interactive docs.
_OPENAPI_TAGS = [
    {"name": "auth", "description": "Register, log in, refresh, and revoke tokens."},
    {"name": "workspaces", "description": "Create a workspace for the signed-in user."},
    {"name": "api-keys", "description": "Create, list, and revoke workspace API keys."},
    {
        "name": "endpoints",
        "description": "Register and manage webhook endpoints and their event subscriptions.",
    },
    {
        "name": "webhooks",
        "description": "Send events; Hookforge fans them out to matching endpoints.",
    },
    {
        "name": "deliveries",
        "description": "Inspect delivery history and attempts; replay a delivery (JWT only).",
    },
    {
        "name": "analytics",
        "description": "Workspace and per-endpoint delivery rollups.",
    },
    {"name": "alerts", "description": "Alert rules and the notifications they fire."},
    {
        "name": "members",
        "description": "Manage workspace members and their roles (admin only).",
    },
    {
        "name": "invitations",
        "description": "Invite users by email and accept invitations (admin only; accept is public).",
    },
    {
        "name": "audit",
        "description": "The workspace's immutable audit trail (admin only).",
    },
    {"name": "health", "description": "Liveness and readiness probes."},
]

_CONTACT = {"name": "Hookforge", "url": "https://hookforge.example.com"}
_LICENSE_INFO = {"name": "MIT", "identifier": "MIT"}


def _operation_id(route: APIRoute) -> str:
    """Deterministic, human-readable ``operationId``s for clean SDK codegen.

    FastAPI's default id is ``<name>_<path>_<method>`` (e.g.
    ``send_event_api_v1_events_send_post``), which yields ugly generated method
    and class names. The route handlers are already named as clean ``verb_noun``
    actions (``send_event``, ``list_endpoints``, ``replay_delivery``) and are
    unique across the app, so the handler name is the id; the resource grouping
    comes from each route's ``tags``. Metadata only — no behavior change.

    Version-safe: a future ``/api/v2`` mount of the SAME handlers would reuse these
    names and collide, so a v2 route is prefixed with ``v2_``. v1 ids are left
    untouched (the SDKs pin them and CI's contract gate stays green) — see § API
    versioning: /v2 ships as a mechanism, no forced breaking change in Phase 6.
    """
    if "/api/v2/" in route.path:
        return f"v2_{route.name}"
    return route.name


_docs_enabled = get_settings().app.docs_enabled

app = FastAPI(
    # `app.openapi()` still works with these off, so the export script and the
    # contract tests keep reading the schema in-process.
    docs_url="/docs" if _docs_enabled else None,
    redoc_url="/redoc" if _docs_enabled else None,
    openapi_url="/openapi.json" if _docs_enabled else None,
    title="Hookforge",
    version="0.1.0",
    summary="Self-hosted webhook delivery — send, sign, deliver, retry, and observe.",
    description=_API_DESCRIPTION,
    contact=_CONTACT,
    license_info=_LICENSE_INFO,
    servers=_SERVERS,
    openapi_tags=_OPENAPI_TAGS,
    generate_unique_id_function=_operation_id,
    lifespan=lifespan,
)

_settings = get_settings()

app.add_middleware(
    BodySizeLimitMiddleware,
    max_bytes=_settings.max_request_body_bytes,
)
# Metrics is OUTER than the body-size guard so a 413 rejection is still counted. Both
# the middleware and the /metrics route below are gated on METRICS_ENABLED.
if _settings.metrics.enabled:
    app.add_middleware(MetricsMiddleware)
# Added last -> outermost: every request (including a 413 rejection) gets a request id.
app.add_middleware(RequestIdMiddleware)
# Outermost user middleware: security headers stamp every routed response (API, health,
# handled errors, 413). Genuine unhandled 500s are emitted by Starlette's outer
# ServerErrorMiddleware, so the unhandled-exception handler stamps them itself.
app.add_middleware(SecurityHeadersMiddleware, security=_settings.security)
register_exception_handlers(app)
app.include_router(auth_router, prefix="/api/v1")
app.include_router(workspaces_router, prefix="/api/v1")
_write_limits = [Depends(workspace_write_rate_limit)]
app.include_router(api_keys_router, prefix="/api/v1", dependencies=_write_limits)
app.include_router(endpoints_router, prefix="/api/v1", dependencies=_write_limits)
app.include_router(webhooks_router, prefix="/api/v1", dependencies=_write_limits)
app.include_router(analytics_router, prefix="/api/v1")
app.include_router(alerts_router, prefix="/api/v1", dependencies=_write_limits)
app.include_router(deliveries_router, prefix="/api/v1", dependencies=_write_limits)
app.include_router(members_router, prefix="/api/v1")
app.include_router(invitations_router, prefix="/api/v1")
app.include_router(audit_router, prefix="/api/v1")
# The WS router carries its own absolute path (/ws/deliveries) — no /api/v1 prefix.
app.include_router(ws_router)


@app.get("/health", tags=["health"])
async def health_check() -> dict[str, str]:
    """Liveness — static; the process is up. Never touches DB/Redis (K8s livenessProbe)."""
    return {"status": "ok"}


# Prometheus scrape target. `include_in_schema=False`: it is NOT part of the public,
# SDK-documented data-plane — restrict it to Prometheus via an internal port / scrape
# auth / NetworkPolicy at deploy time (faza6 §K). No workspace_id labels are emitted.
# Registered only when METRICS_ENABLED (else the endpoint is absent, not just empty).
async def metrics_endpoint() -> Response:
    return Response(
        content=generate_latest(_metrics_registry), media_type=CONTENT_TYPE_LATEST
    )


if _settings.metrics.enabled:
    app.add_api_route(
        "/metrics", metrics_endpoint, include_in_schema=False, tags=["health"]
    )


@app.get("/readyz", tags=["health"])
async def readiness_check(request: Request) -> JSONResponse:
    """Readiness — 200 only when this pod can actually serve: Postgres and Redis are
    both reachable. 503 otherwise, so K8s stops routing traffic to it (readinessProbe).
    """
    db: Database = request.app.state.db
    redis_conn: RedisConnection = request.app.state.redis
    checks: dict[str, str] = {}
    healthy = True

    try:
        async with db.session_scope() as session:
            await session.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception:
        checks["database"] = "unavailable"
        healthy = False

    try:
        await redis_conn.get_client().ping()
        checks["redis"] = "ok"
    except Exception:
        checks["redis"] = "unavailable"
        healthy = False

    return JSONResponse(
        status_code=200 if healthy else 503,
        content={"status": "ready" if healthy else "unavailable", "checks": checks},
    )
