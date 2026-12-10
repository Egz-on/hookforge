"""Unit tests for EvaluateAlertRules: threshold + cooldown/dedup + failed-send audit."""

from __future__ import annotations

from uuid import uuid4
from datetime import UTC, datetime, timedelta

import pytest

from domain.entities.alert_notification import AlertNotificationStatus
from domain.entities.alert_rule import AlertChannel, AlertDestination, AlertRule


def _rule(**kw: object) -> AlertRule:
    defaults: dict[str, object] = {
        "workspace_id": uuid4(),
        "failure_threshold": 3,
        "window_minutes": 60,
        "channel": AlertChannel.EMAIL,
        "destination": AlertDestination("ops@example.com", AlertChannel.EMAIL),
    }
    defaults.update(kw)
    return AlertRule(**defaults)  # type: ignore[arg-type]


class TestEvaluate:
    @pytest.mark.security
    async def test_many_rules_cannot_multiply_mail_to_same_recipient(
        self,
        evaluate_alert_rules,
        alert_rule_repo,
        delivery_repo,
        notification_sender,
    ) -> None:
        workspace = uuid4()
        for index in range(20):
            await alert_rule_repo.save(
                _rule(
                    workspace_id=workspace,
                    destination=AlertDestination(
                        "OPS@example.com" if index % 2 else "ops@example.com",
                        AlertChannel.EMAIL,
                    ),
                )
            )
        delivery_repo.failure_count_result = 10
        assert await evaluate_alert_rules.evaluate() == 1
        assert len(notification_sender.calls) == 1
        assert await evaluate_alert_rules.evaluate() == 0

    @pytest.mark.security
    async def test_destination_cooldown_survives_rule_edit_and_recreation(
        self,
        evaluate_alert_rules,
        alert_rule_repo,
        delivery_repo,
        notification_sender,
    ) -> None:
        workspace = uuid4()
        original = _rule(workspace_id=workspace)
        await alert_rule_repo.save(original)
        delivery_repo.failure_count_result = 10
        assert await evaluate_alert_rules.evaluate_rule(original.id)
        original.destination = AlertDestination("other@example.com", AlertChannel.EMAIL)
        await alert_rule_repo.save(original)
        replacement = _rule(workspace_id=workspace)
        await alert_rule_repo.save(replacement)
        assert await evaluate_alert_rules.evaluate_rule(replacement.id) is False
        await alert_rule_repo.delete(original.id)
        assert await evaluate_alert_rules.evaluate_rule(replacement.id) is False
        assert len(notification_sender.calls) == 1

    async def test_destination_cooldown_is_workspace_scoped(
        self,
        evaluate_alert_rules,
        alert_rule_repo,
        delivery_repo,
        notification_sender,
    ) -> None:
        await alert_rule_repo.save(_rule(workspace_id=uuid4()))
        await alert_rule_repo.save(_rule(workspace_id=uuid4()))
        delivery_repo.failure_count_result = 10
        assert await evaluate_alert_rules.evaluate() == 2
        assert len(notification_sender.calls) == 2

    async def test_destination_cooldown_expires_at_configured_boundary(
        self,
        evaluate_alert_rules,
        alert_rule_repo,
        alert_notification_repo,
        delivery_repo,
        notification_sender,
        monkeypatch,
    ) -> None:
        rule = _rule()
        await alert_rule_repo.save(rule)
        delivery_repo.failure_count_result = 10
        sent_at = datetime(2026, 11, 12, 12, tzinfo=UTC)
        await alert_notification_repo.record_destination_sent(
            rule.workspace_id, "email", rule.destination.value, sent_at
        )

        class Clock(datetime):
            current = sent_at + timedelta(seconds=3599)

            @classmethod
            def now(cls, tz=None):
                return cls.current

        monkeypatch.setattr(
            "application.use_cases.evaluate_alert_rules.datetime", Clock
        )
        assert await evaluate_alert_rules.evaluate_rule(rule.id) is False
        Clock.current = sent_at + timedelta(seconds=3600)
        assert await evaluate_alert_rules.evaluate_rule(rule.id) is True
        assert len(notification_sender.calls) == 1

    async def test_below_threshold_does_not_fire(
        self, evaluate_alert_rules, alert_rule_repo, delivery_repo, notification_sender
    ) -> None:
        await alert_rule_repo.save(_rule(failure_threshold=3))
        delivery_repo.failure_count_result = 2

        sent = await evaluate_alert_rules.evaluate()

        assert sent == 0
        assert notification_sender.calls == []

    async def test_at_threshold_fires_once_and_logs(
        self,
        evaluate_alert_rules,
        alert_rule_repo,
        alert_notification_repo,
        delivery_repo,
        notification_sender,
    ) -> None:
        rule = _rule(failure_threshold=3)
        await alert_rule_repo.save(rule)
        delivery_repo.failure_count_result = 3

        sent = await evaluate_alert_rules.evaluate()

        assert sent == 1
        assert len(notification_sender.calls) == 1
        channel, destination, _subject, body = notification_sender.calls[0]
        assert channel is AlertChannel.EMAIL
        assert destination == "ops@example.com"
        # ids + counts only — the body identifies the rule and the breach count.
        assert str(rule.id) in body
        assert "3" in body  # the failure count
        assert "secret" not in body.lower()
        logged = await alert_notification_repo.list_by_rule(rule.id)
        assert len(logged) == 1
        assert logged[0].status == AlertNotificationStatus.SENT

    async def test_second_run_within_cooldown_is_suppressed(
        self, evaluate_alert_rules, alert_rule_repo, delivery_repo, notification_sender
    ) -> None:
        await alert_rule_repo.save(_rule(failure_threshold=3))
        delivery_repo.failure_count_result = 5

        first = await evaluate_alert_rules.evaluate()
        second = await evaluate_alert_rules.evaluate()

        assert first == 1
        assert second == 0  # dedup: prior send is inside the cooldown
        assert len(notification_sender.calls) == 1

    async def test_failed_send_is_audited_and_retried_next_tick(
        self,
        evaluate_alert_rules,
        alert_rule_repo,
        alert_notification_repo,
        delivery_repo,
        notification_sender,
    ) -> None:
        rule = _rule(failure_threshold=3)
        await alert_rule_repo.save(rule)
        delivery_repo.failure_count_result = 4
        notification_sender.fail = True

        first = await evaluate_alert_rules.evaluate()
        assert first == 0
        logged = await alert_notification_repo.list_by_rule(rule.id)
        assert len(logged) == 1
        assert logged[0].status == AlertNotificationStatus.FAILED

        # A FAILED attempt must NOT start the cooldown — the next tick retries.
        notification_sender.fail = False
        second = await evaluate_alert_rules.evaluate()
        assert second == 1
        assert len(notification_sender.calls) == 1

    async def test_inactive_rules_are_skipped(
        self, evaluate_alert_rules, alert_rule_repo, delivery_repo, notification_sender
    ) -> None:
        rule = _rule(failure_threshold=1)
        rule.deactivate()
        await alert_rule_repo.save(rule)
        delivery_repo.failure_count_result = 10

        assert await evaluate_alert_rules.evaluate() == 0
        assert notification_sender.calls == []


class TestEvaluateRule:
    """The per-rule entry point the Beat task drives once per rule, each in its own
    transaction, so a SENT row is durable before the next rule (faza4.md § H)."""

    async def test_fires_then_dedups_within_cooldown(
        self,
        evaluate_alert_rules,
        alert_rule_repo,
        alert_notification_repo,
        delivery_repo,
        notification_sender,
    ) -> None:
        rule = _rule(failure_threshold=3)
        await alert_rule_repo.save(rule)
        delivery_repo.failure_count_result = 3

        first = await evaluate_alert_rules.evaluate_rule(rule.id)
        second = await evaluate_alert_rules.evaluate_rule(rule.id)

        assert first is True
        assert second is False  # prior SENT row is inside the cooldown
        assert len(notification_sender.calls) == 1
        logged = await alert_notification_repo.list_by_rule(rule.id)
        assert [n.status for n in logged] == [AlertNotificationStatus.SENT]

    async def test_below_threshold_does_not_fire(
        self, evaluate_alert_rules, alert_rule_repo, delivery_repo, notification_sender
    ) -> None:
        rule = _rule(failure_threshold=5)
        await alert_rule_repo.save(rule)
        delivery_repo.failure_count_result = 4

        assert await evaluate_alert_rules.evaluate_rule(rule.id) is False
        assert notification_sender.calls == []

    async def test_inactive_rule_is_skipped(
        self, evaluate_alert_rules, alert_rule_repo, delivery_repo, notification_sender
    ) -> None:
        rule = _rule(failure_threshold=1)
        rule.deactivate()
        await alert_rule_repo.save(rule)
        delivery_repo.failure_count_result = 10

        assert await evaluate_alert_rules.evaluate_rule(rule.id) is False
        assert notification_sender.calls == []

    async def test_unknown_rule_id_is_a_noop(
        self, evaluate_alert_rules, delivery_repo, notification_sender
    ) -> None:
        delivery_repo.failure_count_result = 10

        assert await evaluate_alert_rules.evaluate_rule(uuid4()) is False
        assert notification_sender.calls == []
