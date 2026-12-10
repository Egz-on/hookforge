"""Request/response schemas for the endpoints router."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

# An event type is `resource.action`; 255 matches EventSendRequest.event_type and
# stays well under Postgres' btree row limit (an oversized value would otherwise
# overflow the endpoint_subscriptions index and surface as a 500, not a 422).
_EventType = Annotated[str, Field(max_length=255)]
# A ceiling on subscriptions per endpoint — one request must not be able to insert
# an unbounded number of endpoint_subscriptions rows.
_MAX_EVENT_TYPES = 100
# A caller-supplied signing secret must be strong enough to make HMAC forgery
# infeasible; an empty/trivial secret would silently defeat signature verification.
_MIN_SECRET_LEN = 16
_MAX_SECRET_LEN = 256

# extra="forbid": reject unknown body keys. On the partial-update PATCH surface a
# silently-ignored typo'd field is indistinguishable from a successful no-op.
_STRICT = ConfigDict(extra="forbid")


class EndpointCreate(BaseModel):
    model_config = _STRICT

    url: str = Field(min_length=1, max_length=2048)
    # No min-count here: the domain owns the "at least one event type" rule so an
    # empty list yields a single, consistent InvalidEventTypeError (422), not a
    # different Pydantic error code. The bounds below only cap size.
    event_types: list[_EventType] = Field(max_length=_MAX_EVENT_TYPES)
    secret: str | None = Field(
        default=None, min_length=_MIN_SECRET_LEN, max_length=_MAX_SECRET_LEN
    )


class EndpointUpdate(BaseModel):
    """Partial update — every field optional; only the provided ones change."""

    model_config = _STRICT

    url: str | None = Field(default=None, min_length=1, max_length=2048)
    event_types: list[_EventType] | None = Field(
        default=None, max_length=_MAX_EVENT_TYPES
    )
    is_active: bool | None = None


class EndpointResponse(BaseModel):
    """Read model (get/list/update) — never carries the secret."""

    id: UUID
    url: str
    event_types: list[str]
    is_active: bool
    failure_count: int
    created_at: datetime


class EndpointCreatedResponse(EndpointResponse):
    """Create-only response — the signing secret is shown here exactly once.

    A distinct model (not a nullable field on EndpointResponse) makes it
    structurally impossible to leak the secret on a read path.
    """

    secret: str
