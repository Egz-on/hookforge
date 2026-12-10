"""WebhookMessage entity representing a message to be sent to a webhook endpoint."""

from dataclasses import dataclass, field
from datetime import datetime, UTC
from typing import Any
from uuid import UUID, uuid4
from domain.entities.endpoint import EventType


@dataclass
class WebhookMessage:
    workspace_id: UUID
    event_type: EventType
    payload: dict[str, Any]
    id: UUID = field(default_factory=uuid4)
    idempotency_key: str | None = None
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))
