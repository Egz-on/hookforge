"""DTOs for event dispatch and delivery reads (dataclasses — Pydantic stays in presentation)."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from uuid import UUID


@dataclass(frozen=True, slots=True)
class DispatchEventInput:
    workspace_id: UUID
    event_type: str
    payload: dict[str, Any] = field(
        hash=False
    )  # unhashable field — excluded from __hash__
    idempotency_key: str | None = None


@dataclass(frozen=True, slots=True)
class DispatchEventOutput:
    message_id: UUID
    delivery_ids: list[UUID] = field(
        hash=False
    )  # unhashable field — excluded from __hash__
    duplicate: bool = (
        False  # True on an idempotency hit — presentation returns 200, not 201
    )


@dataclass(frozen=True, slots=True)
class DeliveryView:
    """Read model for a message delivery — current status + retry state, no behavior."""

    id: UUID
    webhook_message_id: UUID
    endpoint_id: UUID
    status: str
    attempt_count: int
    next_retry_at: datetime | None
    completed_at: datetime | None
    last_http_status: int | None
    last_latency_ms: int | None


@dataclass(frozen=True, slots=True)
class DeliveryAttemptView:
    """Read model for one delivery attempt (the append-only try log row)."""

    id: UUID
    message_delivery_id: UUID
    attempt_number: int
    status: str
    http_status_code: int | None
    response_body: str | None
    latency_ms: int | None
    attempted_at: datetime
