"""MessageDelivery aggregate representing the delivery of one webhook message to one endpoint.

One row per (webhook_message, endpoint) pair. Owns the aggregate status and the retry
state; individual HTTP tries are recorded separately as append-only DeliveryAttempt logs.
"""

from dataclasses import dataclass, field
from datetime import datetime, timedelta, UTC
from enum import StrEnum
from uuid import UUID, uuid4


RETRY_DELAYS_SECONDS = [60, 300, 1800, 7200]


class DeliveryStatus(StrEnum):
    PENDING = "pending"
    SUCCESS = "success"
    FAILED = "failed"
    DEAD_LETTER = "dead_letter"


@dataclass
class MessageDelivery:
    webhook_message_id: UUID
    endpoint_id: UUID
    id: UUID = field(default_factory=uuid4)
    status: DeliveryStatus = DeliveryStatus.PENDING
    attempt_count: int = 0
    next_retry_at: datetime | None = None
    claimed_until: datetime | None = None
    completed_at: datetime | None = None
    last_http_status: int | None = None
    last_latency_ms: int | None = None

    def begin_attempt(self) -> int:
        self.attempt_count += 1
        self.next_retry_at = None
        self.claimed_until = None
        return self.attempt_count

    def mark_success(self, http_status_code: int, latency_ms: int) -> None:
        self.status = DeliveryStatus.SUCCESS
        self.last_http_status = http_status_code
        self.last_latency_ms = latency_ms
        self.next_retry_at = None
        self.completed_at = datetime.now(UTC)

    def mark_failed(self, http_status_code: int | None, latency_ms: int | None) -> None:
        self.status = DeliveryStatus.FAILED
        self.last_http_status = http_status_code
        self.last_latency_ms = latency_ms

    def mark_dead_letter(self) -> None:
        self.status = DeliveryStatus.DEAD_LETTER
        self.next_retry_at = None
        self.completed_at = datetime.now(UTC)

    def can_retry(self) -> bool:
        # attempt_count <= len(...) so every delay gets used: 1 initial try + 4 retries
        return self.attempt_count <= len(RETRY_DELAYS_SECONDS)

    def schedule_retry(
        self, delays: tuple[float, ...] | None = None
    ) -> datetime | None:
        if not self.can_retry():
            return None
        delay = (delays or RETRY_DELAYS_SECONDS)[self.attempt_count - 1]
        self.status = DeliveryStatus.PENDING
        self.next_retry_at = datetime.now(UTC) + timedelta(seconds=delay)
        return self.next_retry_at
