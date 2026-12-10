"""Request/response schemas for the webhooks (events) router."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class EventSendRequest(BaseModel):
    # extra="forbid": a typo'd top-level key must fail loudly, not be dropped.
    model_config = ConfigDict(extra="forbid")

    event_type: str = Field(min_length=1, max_length=255)
    # NOTE: the per-request body size is bounded by the body-limit middleware in
    # api/main.py — Pydantic cannot cap a dict's serialized size here.
    payload: dict[str, Any]
    # min_length=1: an empty-string key is a degenerate idempotency key (it would
    # dedup unrelated events); treat "" as invalid, not as "no key".
    idempotency_key: str | None = Field(default=None, min_length=1, max_length=255)


class EventSendResponse(BaseModel):
    message_id: UUID
    delivery_ids: list[UUID]
    # True when an idempotency key matched an existing message: the handler
    # returns 200 (no new dispatch) instead of 202.
    duplicate: bool
