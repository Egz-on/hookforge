"""DTOs for workspace invitations (dataclasses — Pydantic stays in presentation).

`email` / `role` cross the boundary as plain strings; the use case wraps them into
the `Email` / `Role` value objects (which validate) so presentation never touches VOs.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID


@dataclass(frozen=True, slots=True)
class InvitationInput:
    workspace_id: UUID
    email: str
    role: str


@dataclass(frozen=True, slots=True)
class InvitationView:
    """Read model for listing invitations — never exposes `token_hash`."""

    id: UUID
    workspace_id: UUID
    email: str
    role: str
    expires_at: datetime
    created_at: datetime


@dataclass(frozen=True, slots=True)
class InvitationCreatedResult:
    """Result of creating an invitation — carries the raw token + accept link ONCE.

    SECURITY: `raw_token` / `accept_url` are the single-use secret. Presentation MUST
    NOT expose them in the HTTP response — the admin gets only `invitation_id`; the
    raw token travels solely inside the emailed link (faza6 invitation flow). They sit
    on the result so the use case can build the email and tests can assert what was sent.
    """

    invitation_id: UUID
    email: str
    role: str
    expires_at: datetime
    raw_token: str
    accept_url: str


@dataclass(frozen=True, slots=True)
class InvitationAcceptResult:
    workspace_id: UUID
    user_id: UUID
    role: str
