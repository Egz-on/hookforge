"""Request/response schemas for the members router."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel

from domain.entities.workspace_member import Role


class RoleChangeRequest(BaseModel):
    # A `Role` field validates the value at the boundary (unknown -> 422); assigning
    # `owner` is accepted here but rejected by the use case (409) — ownership transfer
    # is a separate action.
    role: Role


class MemberResponse(BaseModel):
    workspace_id: UUID
    user_id: UUID
    role: str
    created_at: datetime
