"""Unit tests for AlertRuleUseCases orchestration (fake repo)."""

from __future__ import annotations

from uuid import uuid4

import pytest

from application.dtos.alert_dtos import (
    AlertNotificationView,
    AlertRuleInput,
    AlertRuleView,
)
from domain.entities.alert_notification import (
    AlertNotification,
    AlertNotificationStatus,
)
from domain.entities.endpoint import Endpoint, EndpointURL, EventType
from domain.exceptions.domain_exceptions import (
    AlertRuleNotFoundError,
    EndpointNotFoundError,
    InvalidAlertChannelError,
    InvalidAlertDestinationError,
    UnapprovedAlertDestinationError,
)


def _endpoint(workspace_id) -> Endpoint:
    return Endpoint(
        workspace_id=workspace_id,
        url=EndpointURL("https://example.com/hook"),
        secret="whsec_x",
        event_types=[EventType("user.created")],
    )


def _input(**kw: object) -> AlertRuleInput:
    defaults: dict[str, object] = {
        "workspace_id": uuid4(),
        "failure_threshold": 3,
        "window_minutes": 60,
        "channel": "email",
        "destination": "ops@example.com",
    }
    defaults.update(kw)
    return AlertRuleInput(**defaults)  # type: ignore[arg-type]


async def test_alert_rule_quota_is_scoped_to_workspace(alert_rule_use_cases):
    from domain.common.constants import WorkspaceLimits
    from domain.exceptions.domain_exceptions import WorkspaceQuotaExceededError

    workspace = uuid4()
    for _ in range(WorkspaceLimits.ALERT_RULES):
        await alert_rule_use_cases.create(_input(workspace_id=workspace))
    with pytest.raises(WorkspaceQuotaExceededError):
        await alert_rule_use_cases.create(_input(workspace_id=workspace))
    assert (await alert_rule_use_cases.create(_input())).id is not None


class TestCreate:
    @pytest.mark.security
    async def test_unapproved_recipient_is_rejected_without_creating_rule(
        self, alert_rule_use_cases, alert_rule_repo
    ) -> None:
        with pytest.raises(UnapprovedAlertDestinationError, match="Ask the operator"):
            await alert_rule_use_cases.create(
                _input(destination="stranger@example.com")
            )
        assert alert_rule_repo.saved == {}

    @pytest.mark.security
    async def test_approval_is_exact_mailbox_not_domain_or_alias(
        self, alert_rule_use_cases
    ) -> None:
        for address in (
            "other@example.com",
            "ops+extra@example.com",
            "ops@example.com.evil.test",
        ):
            with pytest.raises(UnapprovedAlertDestinationError):
                await alert_rule_use_cases.create(_input(destination=address))
        assert (
            await alert_rule_use_cases.create(_input(destination="OPS@EXAMPLE.COM"))
        ).is_active

    async def test_creates_and_persists(
        self, alert_rule_use_cases, alert_rule_repo
    ) -> None:
        ws = uuid4()
        view = await alert_rule_use_cases.create(_input(workspace_id=ws))
        assert isinstance(view, AlertRuleView)
        assert view.channel == "email"
        assert view.destination == "ops@example.com"
        assert view.is_active is True
        stored = await alert_rule_repo.get_by_id(view.id)
        assert stored is not None and stored.workspace_id == ws

    async def test_rejects_unknown_channel(self, alert_rule_use_cases) -> None:
        with pytest.raises(InvalidAlertChannelError):
            await alert_rule_use_cases.create(_input(channel="carrier-pigeon"))

    async def test_rejects_malformed_destination(self, alert_rule_use_cases) -> None:
        with pytest.raises(InvalidAlertDestinationError):
            await alert_rule_use_cases.create(_input(destination="not-an-email"))

    @pytest.mark.security
    async def test_update_cannot_redirect_an_approved_rule(
        self, alert_rule_use_cases, alert_rule_repo
    ) -> None:
        data = _input()
        original = await alert_rule_use_cases.create(data)
        with pytest.raises(UnapprovedAlertDestinationError):
            await alert_rule_use_cases.update(
                original.id, data.workspace_id, destination="stranger@example.com"
            )
        assert (
            await alert_rule_repo.get_by_id(original.id)
        ).destination.value == "ops@example.com"

    @pytest.mark.security
    async def test_legacy_unapproved_rule_can_be_disabled_but_not_reactivated(
        self, alert_rule_use_cases, alert_rule_repo
    ) -> None:
        data = _input()
        original = await alert_rule_use_cases.create(data)
        alert_rule_use_cases._approved_recipients = frozenset()
        assert (
            await alert_rule_use_cases.update(
                original.id, data.workspace_id, is_active=False
            )
        ).is_active is False
        with pytest.raises(UnapprovedAlertDestinationError):
            await alert_rule_use_cases.update(
                original.id, data.workspace_id, is_active=True
            )

    async def test_scoped_rule_accepts_owned_endpoint(
        self, alert_rule_use_cases, endpoint_repo
    ) -> None:
        ws = uuid4()
        endpoint = _endpoint(ws)
        await endpoint_repo.save(endpoint)
        view = await alert_rule_use_cases.create(
            _input(workspace_id=ws, endpoint_id=endpoint.id)
        )
        assert view.endpoint_id == endpoint.id

    async def test_scoped_rule_rejects_unknown_endpoint(
        self, alert_rule_use_cases
    ) -> None:
        # A missing endpoint id must be a 404, not a raw FK IntegrityError (500).
        with pytest.raises(EndpointNotFoundError):
            await alert_rule_use_cases.create(
                _input(workspace_id=uuid4(), endpoint_id=uuid4())
            )

    async def test_scoped_rule_rejects_foreign_endpoint(
        self, alert_rule_use_cases, endpoint_repo
    ) -> None:
        # An endpoint owned by another workspace reads as not-found (anti-enumeration):
        # no 201-vs-error oracle, and no silently-dead cross-workspace rule.
        endpoint = _endpoint(uuid4())
        await endpoint_repo.save(endpoint)
        with pytest.raises(EndpointNotFoundError):
            await alert_rule_use_cases.create(
                _input(workspace_id=uuid4(), endpoint_id=endpoint.id)
            )


class TestGetAndList:
    async def test_deletion_of_rule_with_history_returns_conflict(
        self, alert_rule_use_cases, alert_notification_repo
    ) -> None:
        from domain.entities.alert_notification import (
            AlertNotification,
            AlertNotificationStatus,
        )
        from domain.exceptions.domain_exceptions import AlertRuleInUseError

        workspace = uuid4()
        rule = await alert_rule_use_cases.create(_input(workspace_id=workspace))
        await alert_notification_repo.save(
            AlertNotification(rule.id, status=AlertNotificationStatus.FAILED)
        )
        with pytest.raises(AlertRuleInUseError, match="Disable it instead"):
            await alert_rule_use_cases.delete(rule.id, workspace)
        assert len(await alert_notification_repo.list_by_rule(rule.id)) == 1
        assert (await alert_rule_use_cases.get(rule.id, workspace)).id == rule.id
        assert not (
            await alert_rule_use_cases.update(rule.id, workspace, is_active=False)
        ).is_active

    async def test_get_own_rule(self, alert_rule_use_cases) -> None:
        ws = uuid4()
        created = await alert_rule_use_cases.create(_input(workspace_id=ws))
        fetched = await alert_rule_use_cases.get(created.id, ws)
        assert fetched.id == created.id

    async def test_get_foreign_rule_is_not_found(self, alert_rule_use_cases) -> None:
        created = await alert_rule_use_cases.create(_input(workspace_id=uuid4()))
        with pytest.raises(AlertRuleNotFoundError):
            await alert_rule_use_cases.get(created.id, uuid4())

    async def test_list_is_workspace_scoped(self, alert_rule_use_cases) -> None:
        ws = uuid4()
        await alert_rule_use_cases.create(_input(workspace_id=ws))
        await alert_rule_use_cases.create(_input(workspace_id=ws))
        await alert_rule_use_cases.create(_input(workspace_id=uuid4()))
        rules = await alert_rule_use_cases.list(ws)
        assert len(rules) == 2
        assert all(r.workspace_id == ws for r in rules)


class TestUpdate:
    async def test_updates_threshold_and_window(self, alert_rule_use_cases) -> None:
        ws = uuid4()
        created = await alert_rule_use_cases.create(_input(workspace_id=ws))
        updated = await alert_rule_use_cases.update(
            created.id, ws, failure_threshold=10, window_minutes=15
        )
        assert updated.failure_threshold == 10
        assert updated.window_minutes == 15

    async def test_deactivate_and_reactivate(self, alert_rule_use_cases) -> None:
        ws = uuid4()
        created = await alert_rule_use_cases.create(_input(workspace_id=ws))
        deactivated = await alert_rule_use_cases.update(created.id, ws, is_active=False)
        assert deactivated.is_active is False
        reactivated = await alert_rule_use_cases.update(created.id, ws, is_active=True)
        assert reactivated.is_active is True

    async def test_update_destination_revalidates(self, alert_rule_use_cases) -> None:
        ws = uuid4()
        created = await alert_rule_use_cases.create(_input(workspace_id=ws))
        with pytest.raises(InvalidAlertDestinationError):
            await alert_rule_use_cases.update(created.id, ws, destination="bad")

    async def test_update_foreign_is_not_found(self, alert_rule_use_cases) -> None:
        created = await alert_rule_use_cases.create(_input(workspace_id=uuid4()))
        with pytest.raises(AlertRuleNotFoundError):
            await alert_rule_use_cases.update(created.id, uuid4(), window_minutes=5)


class TestDelete:
    async def test_deletes_own_rule(
        self, alert_rule_use_cases, alert_rule_repo
    ) -> None:
        ws = uuid4()
        created = await alert_rule_use_cases.create(_input(workspace_id=ws))
        await alert_rule_use_cases.delete(created.id, ws)
        assert await alert_rule_repo.get_by_id(created.id) is None

    async def test_delete_foreign_is_not_found(self, alert_rule_use_cases) -> None:
        created = await alert_rule_use_cases.create(_input(workspace_id=uuid4()))
        with pytest.raises(AlertRuleNotFoundError):
            await alert_rule_use_cases.delete(created.id, uuid4())


class TestListNotifications:
    async def test_maps_notifications_to_views(
        self, alert_rule_use_cases, alert_notification_repo
    ) -> None:
        rule_id = uuid4()
        await alert_notification_repo.save(
            AlertNotification(
                alert_rule_id=rule_id, status=AlertNotificationStatus.SENT
            )
        )

        views = await alert_rule_use_cases.list_notifications(uuid4())

        assert len(views) == 1
        assert isinstance(views[0], AlertNotificationView)
        assert views[0].alert_rule_id == rule_id
        assert views[0].status == "sent"

    async def test_empty_when_no_notifications(self, alert_rule_use_cases) -> None:
        assert await alert_rule_use_cases.list_notifications(uuid4()) == []
