"""Webhooks router — POST /events/send (dispatch an event, workspace-scoped).

A new dispatch returns 202 Accepted (delivery is asynchronous — the Celery
worker performs the POSTs). An idempotency hit returns 200 OK with the existing
message and its deliveries, without re-dispatching.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response, status

from application.dtos.auth_dtos import AuthContext
from application.dtos.dispatch_dtos import DispatchEventInput
from application.use_cases.dispatch_event import DispatchEvent
from domain.entities.workspace_member import Role
from presentation.api.v1.schemas.webhook_schemas import (
    EventSendRequest,
    EventSendResponse,
)
from presentation.dependencies.providers import get_dispatch_event
from presentation.dependencies.rbac import require_role

router = APIRouter(tags=["webhooks"])

# Sending events is a member+ action (viewers are read-only); API keys keep it.
_require_send = require_role(Role.MEMBER)


@router.post(
    "/events/send",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=EventSendResponse,
    # The handler downgrades to 200 on an idempotency hit — declare it so the
    # generated OpenAPI schema documents both outcomes.
    responses={
        status.HTTP_200_OK: {
            "model": EventSendResponse,
            "description": "Idempotency hit — the existing message, not re-dispatched.",
        }
    },
)
async def send_event(
    body: EventSendRequest,
    response: Response,
    context: AuthContext = Depends(_require_send),
    dispatch: DispatchEvent = Depends(get_dispatch_event),
) -> EventSendResponse:
    output = await dispatch.dispatch(
        DispatchEventInput(
            workspace_id=context.workspace_id,
            event_type=body.event_type,
            payload=body.payload,
            idempotency_key=body.idempotency_key,
        )
    )
    if output.duplicate:
        # Idempotency hit: nothing was queued — 200, not 202.
        response.status_code = status.HTTP_200_OK
    return EventSendResponse(
        message_id=output.message_id,
        delivery_ids=output.delivery_ids,
        duplicate=output.duplicate,
    )
