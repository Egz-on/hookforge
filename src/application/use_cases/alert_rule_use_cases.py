"""Alert-rule CRUD use cases — create, list, get, update, delete.

One grouped use-case class for the alert-rule resource (same shape as
EndpointUseCases). Every operation is scoped by workspace_id: a rule that exists but
belongs to another workspace is reported as "not found" (anti-enumeration). The
channel/destination strings from the caller are wrapped into the AlertChannel /
AlertDestination value objects here, so their validation runs inside the domain.
"""

from __future__ import annotations

from uuid import UUID

from application.dtos.alert_dtos import (
    AlertNotificationView,
    AlertRuleInput,
    AlertRuleView,
)
from domain.entities.alert_notification import AlertNotification
from domain.entities.alert_rule import AlertChannel, AlertDestination, AlertRule
from domain.common.constants import WorkspaceLimits
from domain.exceptions.domain_exceptions import (
    AlertRuleNotFoundError,
    AlertRuleInUseError,
    EndpointNotFoundError,
    InvalidAlertChannelError,
    WorkspaceQuotaExceededError,
)
from domain.repositories.alert_notification_repository import (
    AlertNotificationRepository,
)
from domain.repositories.alert_rule_repository import AlertRuleRepository
from domain.repositories.endpoint_repository import EndpointRepository
from domain.repositories.workspace_repository import WorkspaceRepository
from domain.services.alert_recipient_policy import ensure_approved_alert_recipient


def _parse_channel(value: str) -> AlertChannel:
    """Wrap a channel string into the VO, translating the enum miss into a domain error.

    `AlertChannel(value)` raises a bare ValueError for an unknown channel; catching it
    here keeps that stdlib type from leaking and maps it to the 422 domain exception.
    """
    try:
        return AlertChannel(value)
    except ValueError as exc:
        raise InvalidAlertChannelError(value) from exc


def _to_view(rule: AlertRule) -> AlertRuleView:
    return AlertRuleView(
        id=rule.id,
        workspace_id=rule.workspace_id,
        endpoint_id=rule.endpoint_id,
        failure_threshold=rule.failure_threshold,
        window_minutes=rule.window_minutes,
        channel=rule.channel.value,
        destination=rule.destination.value,
        is_active=rule.is_active,
        created_at=rule.created_at,
    )


def _to_notification_view(note: AlertNotification) -> AlertNotificationView:
    return AlertNotificationView(
        id=note.id,
        alert_rule_id=note.alert_rule_id,
        message_delivery_id=note.message_delivery_id,
        status=note.status.value,
        sent_at=note.sent_at,
    )


class AlertRuleUseCases:
    def __init__(
        self,
        rules: AlertRuleRepository,
        notifications: AlertNotificationRepository,
        endpoints: EndpointRepository,
        workspaces: WorkspaceRepository,
        approved_recipients: tuple[str, ...] = (),
    ) -> None:
        self._rules = rules
        self._notifications = notifications
        self._endpoints = endpoints
        self._workspaces = workspaces
        self._approved_recipients = frozenset(
            value.casefold() for value in approved_recipients
        )

    async def create(self, data: AlertRuleInput) -> AlertRuleView:
        channel = _parse_channel(data.channel)  # InvalidAlertChannelError (422)
        destination = AlertDestination(
            data.destination, channel
        )  # InvalidAlertDestinationError (422)
        ensure_approved_alert_recipient(destination.value, self._approved_recipients)

        # A scoped rule must target a real endpoint the caller owns. Without this a
        # missing id would surface as a raw FK IntegrityError (500), and a foreign id
        # would insert a rule that can never fire (evaluation scopes by workspace) while
        # leaking, via 201-vs-error, whether that endpoint exists elsewhere. "Missing"
        # and "not yours" both read as not-found (404), matching _get_owned.
        if data.endpoint_id is not None:
            endpoint = await self._endpoints.get_by_id(data.endpoint_id)
            if endpoint is None or endpoint.workspace_id != data.workspace_id:
                raise EndpointNotFoundError()

        await self._workspaces.get_for_update(data.workspace_id)
        if (
            await self._rules.count_by_workspace(data.workspace_id)
            >= WorkspaceLimits.ALERT_RULES
        ):
            raise WorkspaceQuotaExceededError(
                "alert rules", WorkspaceLimits.ALERT_RULES
            )
        rule = AlertRule(
            workspace_id=data.workspace_id,
            failure_threshold=data.failure_threshold,
            window_minutes=data.window_minutes,
            channel=channel,
            destination=destination,
            endpoint_id=data.endpoint_id,
        )
        await self._rules.save(rule)
        return _to_view(rule)

    async def get(self, alert_rule_id: UUID, workspace_id: UUID) -> AlertRuleView:
        rule = await self._get_owned(alert_rule_id, workspace_id)
        return _to_view(rule)

    async def update(
        self,
        alert_rule_id: UUID,
        workspace_id: UUID,
        *,
        failure_threshold: int | None = None,
        window_minutes: int | None = None,
        channel: str | None = None,
        destination: str | None = None,
        is_active: bool | None = None,
    ) -> AlertRuleView:
        await self._workspaces.get_for_update(workspace_id)
        rule = await self._get_owned(alert_rule_id, workspace_id)

        if failure_threshold is not None:
            rule.failure_threshold = failure_threshold
        if window_minutes is not None:
            rule.window_minutes = window_minutes
        if channel is not None or destination is not None:
            # A destination is only valid for a specific channel, so re-validate the
            # pair together: the new channel (or the current one) against the new
            # destination value (or the current one).
            new_channel = (
                _parse_channel(channel) if channel is not None else rule.channel
            )
            new_value = (
                destination if destination is not None else rule.destination.value
            )
            rule.channel = new_channel
            rule.destination = AlertDestination(new_value, new_channel)
        if is_active is not None:
            if is_active:
                rule.activate()
            else:
                rule.deactivate()

        # A legacy unapproved rule may still be disabled. Any edit that would
        # leave it active must satisfy the same approval boundary as creation.
        if rule.is_active or channel is not None or destination is not None:
            ensure_approved_alert_recipient(
                rule.destination.value, self._approved_recipients
            )

        await self._rules.save(rule)
        return _to_view(rule)

    async def delete(self, alert_rule_id: UUID, workspace_id: UUID) -> None:
        await self._workspaces.get_for_update(workspace_id)
        rule = await self._get_owned(alert_rule_id, workspace_id)
        if await self._notifications.has_for_rule(rule.id):
            raise AlertRuleInUseError()
        await self._rules.delete(rule.id)

    async def list_notifications(
        self, workspace_id: UUID, *, limit: int = 50, offset: int = 0
    ) -> list[AlertNotificationView]:
        """The workspace's alert-notification log, paginated (GET /alert-notifications)."""
        notes = await self._notifications.list_by_workspace(
            workspace_id, limit=limit, offset=offset
        )
        return [_to_notification_view(n) for n in notes]

    # Defined last on purpose: `list` shadows the builtin inside the class body, so any
    # later `list[...]` annotation would resolve to this method (mypy error).
    async def list(self, workspace_id: UUID) -> list[AlertRuleView]:
        rules = await self._rules.get_by_workspace_id(workspace_id)
        return [_to_view(r) for r in rules]

    async def _get_owned(self, alert_rule_id: UUID, workspace_id: UUID) -> AlertRule:
        """Load a rule and enforce workspace ownership.

        "Missing" and "belongs to someone else" raise the same error so a caller
        cannot probe which rule ids exist across workspaces.
        """
        rule = await self._rules.get_by_id(alert_rule_id)
        if rule is None or rule.workspace_id != workspace_id:
            raise AlertRuleNotFoundError()
        return rule
