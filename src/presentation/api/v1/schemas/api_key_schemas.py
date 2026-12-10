"""Request/response schemas for the api-keys router."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field


class CreateApiKeyRequest(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    expires_at: datetime | None = None


class ApiKeyResponse(BaseModel):
    """Returned once on creation — `raw_key` is never exposed again."""

    id: UUID
    name: str
    raw_key: str
    created_at: datetime


class ApiKeyListItem(BaseModel):
    """List/read model — never exposes the hash or the raw key."""

    id: UUID
    name: str
    is_active: bool
    created_at: datetime
    last_used_at: datetime | None
    expires_at: datetime | None
