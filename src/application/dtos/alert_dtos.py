"""DTOs for alert rules and notifications (dataclasses — Pydantic stays in presentation).

`channel` / `destination` cross the boundary as plain strings; the use case wraps
them into the AlertChannel / AlertDestination value objects (which validate) so the
presentation layer never touches domain VOs.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID


@dataclass(frozen=True, slots=True)
class AlertRuleInput:
    workspace_id: UUID
    failure_threshold: int
    window_minutes: int
    channel: str
    destination: str
    endpoint_id: UUID | None = None  # None = every endpoint in the workspace


@dataclass(frozen=True, slots=True)
class AlertRuleView:
    id: UUID
    workspace_id: UUID
    endpoint_id: UUID | None
    failure_threshold: int
    window_minutes: int
    channel: str
    destination: str
    is_active: bool
    created_at: datetime


@dataclass(frozen=True, slots=True)
class AlertNotificationView:
    id: UUID
    alert_rule_id: UUID
    message_delivery_id: UUID | None
    status: str
    sent_at: datetime
