"""Request/response schemas for the alerts router (alert rules + notifications)."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

# A rule fires when failures reach the threshold within the window; both must be
# positive. The upper bounds just cap absurd inputs (they are not business rules).
_MAX_THRESHOLD = 100_000
_MAX_WINDOW_MINUTES = 10_080  # one week
_MAX_DESTINATION_LEN = 320  # RFC-5321 max email address length

# extra="forbid": reject unknown body keys so a typo'd field on the PATCH surface
# is a 422, not a silently-ignored no-op.
_STRICT = ConfigDict(extra="forbid")


class AlertRuleCreate(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={
            "example": {
                "failure_threshold": 5,
                "window_minutes": 10,
                "channel": "email",
                "destination": "ops@example.com",
                "endpoint_id": None,
            }
        },
    )

    failure_threshold: int = Field(ge=1, le=_MAX_THRESHOLD)
    window_minutes: int = Field(ge=1, le=_MAX_WINDOW_MINUTES)
    # The domain owns channel/destination validation (AlertChannel / AlertDestination
    # VOs), so an unknown channel or malformed address yields a single, consistent
    # 422 from the use case rather than a divergent Pydantic error.
    channel: str = Field(min_length=1, max_length=32)
    destination: str = Field(min_length=1, max_length=_MAX_DESTINATION_LEN)
    endpoint_id: UUID | None = None  # None = every endpoint in the workspace


class AlertRuleUpdate(BaseModel):
    """Partial update — every field optional; only the provided ones change."""

    model_config = _STRICT

    failure_threshold: int | None = Field(default=None, ge=1, le=_MAX_THRESHOLD)
    window_minutes: int | None = Field(default=None, ge=1, le=_MAX_WINDOW_MINUTES)
    channel: str | None = Field(default=None, min_length=1, max_length=32)
    destination: str | None = Field(
        default=None, min_length=1, max_length=_MAX_DESTINATION_LEN
    )
    is_active: bool | None = None


class AlertRuleResponse(BaseModel):
    id: UUID
    endpoint_id: UUID | None
    failure_threshold: int
    window_minutes: int
    channel: str
    destination: str
    is_active: bool
    created_at: datetime


class AlertNotificationResponse(BaseModel):
    id: UUID
    alert_rule_id: UUID
    message_delivery_id: UUID | None
    status: str
    sent_at: datetime
