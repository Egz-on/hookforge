"""Response schemas for the deliveries router (listing, detail, attempts, replay)."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel


class DeliveryStatusFilter(StrEnum):
    """Durable statuses accepted by ``GET /deliveries?status=``.

    Deliberately NOT the full domain ``DeliveryStatus``: ``failed`` is never persisted
    (Phase 3 rewrites it to ``pending``/``dead_letter`` before the row is saved), so
    accepting it would run a query that matches zero rows and hand back a misleading
    empty list that hides the very failures the caller asked for. FastAPI rejects
    ``?status=failed`` with 422 at the edge. "Permanently failed" is ``dead_letter``;
    a still-retrying delivery is ``pending``.
    """

    PENDING = "pending"
    SUCCESS = "success"
    DEAD_LETTER = "dead_letter"


class DeliveryResponse(BaseModel):
    id: UUID
    webhook_message_id: UUID
    endpoint_id: UUID
    status: str
    attempt_count: int
    next_retry_at: datetime | None
    completed_at: datetime | None
    last_http_status: int | None
    last_latency_ms: int | None


class DeliveryAttemptResponse(BaseModel):
    id: UUID
    message_delivery_id: UUID
    attempt_number: int
    status: str
    http_status_code: int | None
    # The receiver's own response snippet — safe to show the workspace owner; never
    # the webhook payload or the endpoint secret.
    response_body: str | None
    latency_ms: int | None
    attempted_at: datetime


class ReplayResponse(BaseModel):
    new_delivery_id: UUID
    replay_job_id: UUID
