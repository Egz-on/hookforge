"""AlertNotification entity: an append-only log row for one fired alert.

Doubles as the cooldown ledger — EvaluateAlertRules probes the most recent row for
a rule to decide whether it may fire again. Windowed alerts are a count over a time
window, not a single delivery, so `message_delivery_id` is left NULL (the ERD keeps
the optional FK for a possible future per-delivery alert). Modeled like
DeliveryAttempt: a thin, write-once record with no behavior.
"""

from dataclasses import dataclass, field
from datetime import datetime, UTC
from enum import StrEnum
from uuid import UUID, uuid4


class AlertNotificationStatus(StrEnum):
    SENT = "sent"
    FAILED = "failed"


@dataclass
class AlertNotification:
    alert_rule_id: UUID
    status: AlertNotificationStatus
    id: UUID = field(default_factory=uuid4)
    message_delivery_id: UUID | None = None
    sent_at: datetime = field(default_factory=lambda: datetime.now(UTC))
