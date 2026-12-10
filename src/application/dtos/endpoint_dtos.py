"""DTOs for endpoint CRUD (dataclasses — Pydantic stays in presentation)."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from uuid import UUID


@dataclass(frozen=True, slots=True)
class EndpointInput:
    workspace_id: UUID
    url: str
    event_types: list[str] = field(
        hash=False
    )  # unhashable field — excluded from __hash__
    secret: str | None = None  # generated when omitted


@dataclass(frozen=True, slots=True)
class EndpointOutput:
    id: UUID
    workspace_id: UUID
    url: str
    event_types: list[str] = field(
        hash=False
    )  # unhashable field — excluded from __hash__
    is_active: bool
    failure_count: int
    created_at: datetime
    secret: str | None = None  # set ONLY by register (shown once); None on every read
