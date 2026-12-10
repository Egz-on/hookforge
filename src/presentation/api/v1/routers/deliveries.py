"""Deliveries router — history listing, detail, attempt log, and replay.

All reads are workspace-scoped (a foreign/missing delivery reads as 404). Replay is a
human-audited action: it records `actor_user_id`, so it requires user (JWT) auth — an
API key has no user and is rejected with 403.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status

from application.dtos.auth_dtos import AuthContext
from application.dtos.dispatch_dtos import DeliveryAttemptView, DeliveryView
from application.dtos.replay_dtos import ReplayResult
from application.use_cases.list_deliveries import ListDeliveries
from application.use_cases.replay_delivery import ReplayDelivery
from domain.entities.message_delivery import DeliveryStatus
from domain.entities.workspace_member import Role
from presentation.api.v1.schemas.common import ErrorResponse
from presentation.api.v1.schemas.delivery_schemas import (
    DeliveryAttemptResponse,
    DeliveryResponse,
    DeliveryStatusFilter,
    ReplayResponse,
)
from presentation.dependencies.auth import get_current_workspace
from presentation.dependencies.providers import (
    get_list_deliveries,
    get_replay_delivery,
)
from presentation.dependencies.rbac import require_role

router = APIRouter(prefix="/deliveries", tags=["deliveries"])

# Replay is a member+ action AND JWT-only (it records actor_user_id, so an API key —
# no user — is rejected 403). This generalises the old inline user_id guard.
_require_replay = require_role(Role.MEMBER, jwt_only=True)

_MAX_PAGE = 200

# Shared error bodies use the uniform {detail, code} shape.
_NOT_FOUND: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorResponse, "description": "Delivery not found"}
}
_REPLAY_ERRORS: dict[int | str, dict[str, Any]] = {
    403: {"model": ErrorResponse, "description": "Replay requires user (JWT) auth"},
    404: {"model": ErrorResponse, "description": "Delivery not found"},
    409: {"model": ErrorResponse, "description": "Delivery is not replayable"},
}


def _delivery_response(v: DeliveryView) -> DeliveryResponse:
    return DeliveryResponse(
        id=v.id,
        webhook_message_id=v.webhook_message_id,
        endpoint_id=v.endpoint_id,
        status=v.status,
        attempt_count=v.attempt_count,
        next_retry_at=v.next_retry_at,
        completed_at=v.completed_at,
        last_http_status=v.last_http_status,
        last_latency_ms=v.last_latency_ms,
    )


def _attempt_response(v: DeliveryAttemptView) -> DeliveryAttemptResponse:
    return DeliveryAttemptResponse(
        id=v.id,
        message_delivery_id=v.message_delivery_id,
        attempt_number=v.attempt_number,
        status=v.status,
        http_status_code=v.http_status_code,
        response_body=v.response_body,
        latency_ms=v.latency_ms,
        attempted_at=v.attempted_at,
    )


@router.get(
    "",
    response_model=list[DeliveryResponse],
    summary="List deliveries",
    description="Workspace-scoped delivery history, newest first, filterable by "
    "endpoint, status, and event date range.",
)
async def list_deliveries(
    context: AuthContext = Depends(get_current_workspace),
    deliveries: ListDeliveries = Depends(get_list_deliveries),
    endpoint_id: UUID | None = Query(default=None),
    delivery_status: DeliveryStatusFilter | None = Query(default=None, alias="status"),
    since: datetime | None = Query(default=None),
    until: datetime | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=_MAX_PAGE),
    offset: int = Query(default=0, ge=0),
) -> list[DeliveryResponse]:
    # The query param is the durable-only filter enum (?status=failed → 422); widen it
    # to the domain status for the use case (values are identical).
    status = (
        DeliveryStatus(delivery_status.value) if delivery_status is not None else None
    )
    views = await deliveries.list(
        context.workspace_id,
        endpoint_id=endpoint_id,
        status=status,
        since=since,
        until=until,
        limit=limit,
        offset=offset,
    )
    return [_delivery_response(v) for v in views]


@router.get(
    "/{delivery_id}",
    response_model=DeliveryResponse,
    responses=_NOT_FOUND,
    summary="Get a delivery",
    description="One delivery's current status and retry state. A foreign or unknown "
    "id returns 404 (anti-enumeration).",
)
async def get_delivery(
    delivery_id: UUID,
    context: AuthContext = Depends(get_current_workspace),
    deliveries: ListDeliveries = Depends(get_list_deliveries),
) -> DeliveryResponse:
    return _delivery_response(await deliveries.get(context.workspace_id, delivery_id))


@router.get(
    "/{delivery_id}/attempts",
    response_model=list[DeliveryAttemptResponse],
    responses=_NOT_FOUND,
    summary="List a delivery's attempts",
    description="The append-only attempt log for one delivery, in order. A foreign or "
    "unknown delivery id returns 404.",
)
async def list_delivery_attempts(
    delivery_id: UUID,
    context: AuthContext = Depends(get_current_workspace),
    deliveries: ListDeliveries = Depends(get_list_deliveries),
) -> list[DeliveryAttemptResponse]:
    views = await deliveries.attempts(context.workspace_id, delivery_id)
    return [_attempt_response(v) for v in views]


@router.post(
    "/{delivery_id}/replay",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=ReplayResponse,
    responses=_REPLAY_ERRORS,
    summary="Replay a failed delivery",
    description="Clones the message and enqueues a fresh delivery to the same "
    "endpoint (original history untouched). Only failed/dead_letter deliveries are "
    "replayable (else 409). Requires user (JWT) auth — API keys get 403; records the "
    "actor. A foreign or unknown id returns 404.",
)
async def replay_delivery(
    delivery_id: UUID,
    context: AuthContext = Depends(_require_replay),
    replay: ReplayDelivery = Depends(get_replay_delivery),
) -> ReplayResponse:
    assert context.user_id is not None  # jwt_only guarantees a user actor
    result: ReplayResult = await replay.replay(
        context.workspace_id, context.user_id, delivery_id
    )
    return ReplayResponse(
        new_delivery_id=result.new_delivery_id, replay_job_id=result.replay_job_id
    )
