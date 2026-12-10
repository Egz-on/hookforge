"""DeliveryAttempt entity: an append-only log row for a single HTTP delivery try.

Each row records the outcome of one try and never changes afterwards. The aggregate
status and retry state live on MessageDelivery, not here.
"""

from dataclasses import dataclass, field
from datetime import datetime, UTC
from uuid import UUID, uuid4

from domain.entities.message_delivery import DeliveryStatus


@dataclass
class DeliveryAttempt:
    message_delivery_id: UUID
    attempt_number: int
    status: DeliveryStatus
    id: UUID = field(default_factory=uuid4)
    http_status_code: int | None = None
    response_body: str | None = None
    latency_ms: int | None = None
    attempted_at: datetime = field(default_factory=lambda: datetime.now(UTC))
