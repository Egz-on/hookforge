"""Request/response schemas for the invitations router.

SECURITY: the raw invite token is NEVER returned by the API — it is emailed to the
invitee only, and never persisted in cleartext (only its sha256). The create response
carries just the invitation id + metadata; `token_hash` is never exposed anywhere.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field

from domain.entities.workspace_member import Role


class CreateInvitationRequest(BaseModel):
    # EmailStr, matching RegisterRequest: accepting an invite can CREATE a user account,
    # so this path must not validate email more weakly than /auth/register does.
    email: EmailStr = Field(max_length=320)
    # Assigning `owner` is rejected by the use case (409); other roles are allowed.
    role: Role


class InvitationResponse(BaseModel):
    """Returned on create. Deliberately WITHOUT the raw token — the invitee receives
    it by email; the admin gets only the invitation reference (faza6 invitation flow)."""

    invitation_id: UUID
    email: str
    role: str
    expires_at: datetime


class InvitationListItem(BaseModel):
    """List/read model — never exposes `token_hash`."""

    id: UUID
    workspace_id: UUID
    email: str
    role: str
    expires_at: datetime
    created_at: datetime


class AcceptInvitationRequest(BaseModel):
    token: str = Field(min_length=1, max_length=256)
    # New account password, or the existing account password proving ownership.
    password: str | None = Field(default=None, max_length=1024)


class AcceptInvitationResponse(BaseModel):
    workspace_id: UUID
    user_id: UUID
    role: str
