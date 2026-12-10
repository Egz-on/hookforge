"""Request/response schemas for the auth router."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field

from domain.common.constants import Security


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(
        min_length=Security.MIN_PASSWORD_LENGTH,
        max_length=Security.MAX_PASSWORD_LENGTH,
    )
    workspace_name: str = Field(min_length=1, max_length=255)


class RegisterResponse(BaseModel):
    user_id: UUID
    workspace_id: UUID


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class RefreshRequest(BaseModel):
    refresh_token: str


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int  # seconds until the access token expires


class WorkspaceMembershipItem(BaseModel):
    workspace_id: UUID
    name: str
    # Plain `str`, not `Role`: responses expose roles as strings across this API
    # (member_schemas does the same), so adding a role can never break a client's
    # deserializer — only requests validate against the enum.
    role: str
    joined_at: datetime


class MeResponse(BaseModel):
    user_id: UUID
    email: str  # plain str, not EmailStr — responses never re-validate stored data
    is_active: bool
    created_at: datetime
    last_login_at: datetime | None
    # EVERY membership, not the active one: /me is what a client reads before it can
    # pick an X-Workspace-Id, so it must not itself require one. Sorted by joined_at
    # (see AuthUseCases.me) and possibly empty — a user's last membership can be
    # removed without deactivating the user.
    workspaces: list[WorkspaceMembershipItem]
