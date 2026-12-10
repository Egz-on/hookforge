"""DTOs for delivery replay (dataclasses — Pydantic stays in presentation)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID


@dataclass(frozen=True, slots=True)
class ReplayResult:
    """Returned by ReplayDelivery — the new delivery to watch and the audit-row id."""

    new_delivery_id: UUID
    replay_job_id: UUID


@dataclass(frozen=True, slots=True)
class ReplayJobView:
    id: UUID
    workspace_id: UUID
    actor_user_id: UUID
    original_delivery_id: UUID
    new_delivery_id: UUID
    created_at: datetime
