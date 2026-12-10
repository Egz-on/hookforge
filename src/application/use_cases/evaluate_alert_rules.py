"""EvaluateAlertRules — the periodic alert evaluator (Celery Beat, off the delivery hot path).

For each active rule: count failures inside its window, and if the count reaches the
threshold AND no notification has succeeded within the cooldown, send one notification
and append it to alert_notifications. A separate workspace/recipient cooldown
survives changes to individual rules, so duplicate rules cannot multiply sends.

Per-rule isolation: one rule's send failure (or slow SMTP) must not abort the batch,
so each rule is processed independently and a failed send is logged as a FAILED
notification and skipped.

Transaction boundary (Decision #13, docs/faza4.md § In-depth H): the alert email is
irreversible and its destination cooldown must be durable before the next tick.
The Beat task therefore drives `evaluate_rule`
once per rule inside its own `session_scope` — committing per rule, not per pass — so a
flush/commit failure on one rule can't roll back an already-sent rule and re-send it.
`evaluate()` (whole pass, one transaction) is retained only for callers that don't need
that guarantee.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

from application.ports.notification_sender import NotificationSender
from domain.common.constants import AlertDefaults
from domain.entities.alert_notification import (
    AlertNotification,
    AlertNotificationStatus,
)
from domain.entities.alert_rule import AlertRule
from domain.repositories.alert_notification_repository import (
    AlertNotificationRepository,
)
from domain.repositories.alert_rule_repository import AlertRuleRepository
from domain.repositories.message_delivery_repository import MessageDeliveryRepository
from domain.repositories.workspace_repository import WorkspaceRepository


def _build_message(rule: AlertRule, failures: int) -> tuple[str, str]:
    """Build the alert subject/body from ids + counts only.

    Never includes the webhook payload or the endpoint secret — the ledger and the
    notification carry just enough to identify the rule and the breach.
    """
    scope = (
        f"endpoint {rule.endpoint_id}"
        if rule.endpoint_id is not None
        else "any endpoint"
    )
    subject = f"[Hookforge] {failures} failures for {scope}"
    body = (
        f"Alert rule {rule.id} fired.\n"
        f"Failures in the last {rule.window_minutes} min: {failures} "
        f"(threshold {rule.failure_threshold}).\n"
        f"Scope: {scope} (workspace {rule.workspace_id})."
    )
    return subject, body


class EvaluateAlertRules:
    def __init__(
        self,
        rules: AlertRuleRepository,
        notifications: AlertNotificationRepository,
        deliveries: MessageDeliveryRepository,
        notifier: NotificationSender,
        workspaces: WorkspaceRepository,
        cooldown_seconds: int = AlertDefaults.COOLDOWN_SECONDS,
    ) -> None:
        self._rules = rules
        self._notifications = notifications
        self._deliveries = deliveries
        self._notifier = notifier
        self._workspaces = workspaces
        self._cooldown_seconds = cooldown_seconds

    async def evaluate(self) -> int:
        """Run one pass over every active rule in the caller's single transaction;
        returns the number of notifications sent.

        WARNING — do NOT call this from the Beat task. It wraps the whole pass in one
        transaction, so if the commit fails *after* a successful send, the SENT
        alert_notifications and destination cooldown rows are rolled back, the
        cooldown never engages, and the next tick re-sends every alert that fired this
        pass. The Beat task drives `evaluate_rule` once per rule — each in its own
        transaction — so a SENT row is durable before the next rule (see the module
        docstring and docs/faza4.md Decision #13 / § In-depth H). This method is kept
        for callers that don't need per-rule durability (e.g. unit tests).
        """
        sent = 0
        for rule in await self._rules.get_all_active():
            if await self._evaluate_rule(rule):
                sent += 1
        return sent

    async def evaluate_rule(self, rule_id: UUID) -> bool:
        """Evaluate one rule inside the caller's per-rule transaction; returns True if
        a notification was sent.

        The Beat task calls this once per rule, each wrapped in its own `session_scope`,
        so the SENT cooldown-ledger row commits before the next rule is reached — a
        later rule's failure can no longer roll back an already-sent rule and re-send it
        next tick. Re-loads the rule by id so one deactivated or deleted since the
        active-id sweep is skipped rather than acted on stale.
        """
        rule = await self._rules.get_by_id(rule_id)
        if rule is None or not rule.is_active:
            return False
        return await self._evaluate_rule(rule)

    async def _evaluate_rule(self, rule: AlertRule) -> bool:
        # All evaluators and rule mutations use this lock until their transaction
        # commits. Concurrent workers cannot both pass the destination cooldown.
        await self._workspaces.get_for_update(rule.workspace_id)
        current = await self._rules.get_by_id(rule.id)
        if current is None or not current.is_active:
            return False
        rule = current
        now = datetime.now(UTC)
        window_start = now - timedelta(minutes=rule.window_minutes)
        failures = await self._deliveries.count_failures_since(
            rule.workspace_id, rule.endpoint_id, window_start
        )
        if not rule.should_fire(failures):
            return False

        # Shared across rules, stable across edits/deletes, and tenant-scoped.
        last_sent = await self._notifications.last_sent_for_destination(
            rule.workspace_id,
            rule.channel.value,
            rule.destination.value,
        )
        if (
            last_sent is not None
            and (now - last_sent).total_seconds() < self._cooldown_seconds
        ):
            return False

        subject, body = _build_message(rule, failures)
        try:
            await self._notifier.send(
                rule.channel, rule.destination.value, subject, body
            )
        except Exception:
            # Best-effort per rule: audit the failed attempt but don't start the
            # cooldown (a FAILED row isn't a successful "we told them"), so the next
            # tick retries. One rule's transport failure never aborts the batch.
            await self._notifications.save(
                AlertNotification(
                    alert_rule_id=rule.id, status=AlertNotificationStatus.FAILED
                )
            )
            return False

        await self._notifications.save(
            AlertNotification(
                alert_rule_id=rule.id, status=AlertNotificationStatus.SENT
            )
        )
        await self._notifications.record_destination_sent(
            rule.workspace_id,
            rule.channel.value,
            rule.destination.value,
            datetime.now(UTC),
        )
        return True
