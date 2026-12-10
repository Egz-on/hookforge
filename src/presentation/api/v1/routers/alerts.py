"""Alerts router — alert-rule CRUD + the notification log (workspace-scoped, protected).

Handlers are thin: parse schema -> call the use case -> build the response. Domain
errors (InvalidAlertChannel/Destination -> 422, AlertRuleNotFound -> 404) are
translated by the central exception handlers.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status

from application.dtos.alert_dtos import (
    AlertNotificationView,
    AlertRuleInput,
    AlertRuleView,
)
from application.dtos.auth_dtos import AuthContext
from application.use_cases.alert_rule_use_cases import AlertRuleUseCases
from domain.entities.workspace_member import Role
from presentation.api.v1.schemas.alert_schemas import (
    AlertNotificationResponse,
    AlertRuleCreate,
    AlertRuleResponse,
    AlertRuleUpdate,
)
from presentation.api.v1.schemas.common import ErrorResponse
from presentation.dependencies.auth import get_current_workspace
from presentation.dependencies.providers import get_alert_rule_use_cases
from presentation.dependencies.rbac import require_role

router = APIRouter(tags=["alerts"])

# Managing alert rules is admin+ for human callers; API keys keep their capability.
_require_manage = require_role(Role.ADMIN)

_MAX_PAGE = 200

# Shared error bodies use the uniform {detail, code} shape.
_NOT_FOUND: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorResponse, "description": "Alert rule not found"}
}
_INVALID: dict[int | str, dict[str, Any]] = {
    422: {
        "model": ErrorResponse,
        "description": "Invalid channel or unapproved destination",
    }
}


def _rule_response(view: AlertRuleView) -> AlertRuleResponse:
    return AlertRuleResponse(
        id=view.id,
        endpoint_id=view.endpoint_id,
        failure_threshold=view.failure_threshold,
        window_minutes=view.window_minutes,
        channel=view.channel,
        destination=view.destination,
        is_active=view.is_active,
        created_at=view.created_at,
    )


def _notification_response(view: AlertNotificationView) -> AlertNotificationResponse:
    return AlertNotificationResponse(
        id=view.id,
        alert_rule_id=view.alert_rule_id,
        message_delivery_id=view.message_delivery_id,
        status=view.status,
        sent_at=view.sent_at,
    )


@router.post(
    "/alert-rules",
    status_code=status.HTTP_201_CREATED,
    response_model=AlertRuleResponse,
    responses={
        **_INVALID,
        409: {
            "model": ErrorResponse,
            "description": "Workspace alert-rule limit reached",
        },
    },
    summary="Create an alert rule",
    description="Create a rule that fires when failures reach the threshold within "
    "the window. `endpoint_id` null watches every endpoint in the workspace. An "
    "unknown channel, malformed destination, or recipient absent from the operator's "
    "approved mailbox list returns 422. A workspace supports up to 25 rules (409 at "
    "the limit). Rules share a cooldown for the same workspace, channel, and recipient.",
)
async def create_alert_rule(
    body: AlertRuleCreate,
    context: AuthContext = Depends(_require_manage),
    alerts: AlertRuleUseCases = Depends(get_alert_rule_use_cases),
) -> AlertRuleResponse:
    view = await alerts.create(
        AlertRuleInput(
            workspace_id=context.workspace_id,
            failure_threshold=body.failure_threshold,
            window_minutes=body.window_minutes,
            channel=body.channel,
            destination=body.destination,
            endpoint_id=body.endpoint_id,
        )
    )
    return _rule_response(view)


@router.get(
    "/alert-rules",
    response_model=list[AlertRuleResponse],
    summary="List alert rules",
    description="Every alert rule in the caller's workspace.",
)
async def list_alert_rules(
    context: AuthContext = Depends(get_current_workspace),
    alerts: AlertRuleUseCases = Depends(get_alert_rule_use_cases),
) -> list[AlertRuleResponse]:
    views = await alerts.list(context.workspace_id)
    return [_rule_response(v) for v in views]


@router.get(
    "/alert-notifications",
    response_model=list[AlertNotificationResponse],
    summary="List the alert-notification log",
    description="The workspace's alert-notification history, newest first. "
    "Recipient cooldowns are retained independently of individual rules.",
)
async def list_alert_notifications(
    context: AuthContext = Depends(get_current_workspace),
    alerts: AlertRuleUseCases = Depends(get_alert_rule_use_cases),
    limit: int = Query(default=50, ge=1, le=_MAX_PAGE),
    offset: int = Query(default=0, ge=0),
) -> list[AlertNotificationResponse]:
    views = await alerts.list_notifications(
        context.workspace_id, limit=limit, offset=offset
    )
    return [_notification_response(v) for v in views]


@router.get(
    "/alert-rules/{alert_rule_id}",
    response_model=AlertRuleResponse,
    responses=_NOT_FOUND,
    summary="Get an alert rule",
    description="Fetch one rule by id. A foreign or unknown id returns 404 "
    "(anti-enumeration).",
)
async def get_alert_rule(
    alert_rule_id: UUID,
    context: AuthContext = Depends(get_current_workspace),
    alerts: AlertRuleUseCases = Depends(get_alert_rule_use_cases),
) -> AlertRuleResponse:
    return _rule_response(await alerts.get(alert_rule_id, context.workspace_id))


@router.patch(
    "/alert-rules/{alert_rule_id}",
    response_model=AlertRuleResponse,
    responses={**_NOT_FOUND, **_INVALID},
    summary="Update an alert rule",
    description="Partial update — only the provided fields change. Changing the "
    "channel/destination re-validates the pair and recipient approval (422 on a bad "
    "value). Active rules require an approved recipient; an unapproved legacy rule "
    "can still be disabled. An unknown id returns 404.",
)
async def update_alert_rule(
    alert_rule_id: UUID,
    body: AlertRuleUpdate,
    context: AuthContext = Depends(_require_manage),
    alerts: AlertRuleUseCases = Depends(get_alert_rule_use_cases),
) -> AlertRuleResponse:
    view = await alerts.update(
        alert_rule_id,
        context.workspace_id,
        failure_threshold=body.failure_threshold,
        window_minutes=body.window_minutes,
        channel=body.channel,
        destination=body.destination,
        is_active=body.is_active,
    )
    return _rule_response(view)


@router.delete(
    "/alert-rules/{alert_rule_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        **_NOT_FOUND,
        409: {
            "model": ErrorResponse,
            "description": "Rule has notification history; disable it instead",
        },
    },
    summary="Delete an alert rule",
    description="Delete one rule by id. A foreign or unknown id returns 404. "
    "Rules with notification history return 409 and can be disabled instead; "
    "notification history and destination cooldowns are preserved.",
)
async def delete_alert_rule(
    alert_rule_id: UUID,
    context: AuthContext = Depends(_require_manage),
    alerts: AlertRuleUseCases = Depends(get_alert_rule_use_cases),
) -> None:
    await alerts.delete(alert_rule_id, context.workspace_id)
