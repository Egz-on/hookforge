"""DTOs for workspace membership (dataclasses — Pydantic stays in presentation).

`role` crosses the boundary as a plain string; the use case wraps it into the `Role`
value object (which validates) so the presentation layer never touches domain VOs.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID


@dataclass(frozen=True, slots=True)
class RoleChangeInput:
    role: str


@dataclass(frozen=True, slots=True)
class MemberView:
    """Read model for a workspace member — the membership projection (no email;
    the domain WorkspaceMember carries none, and enriching it would be an N+1 over
    users best decided in presentation)."""

    workspace_id: UUID
    user_id: UUID
    role: str
    created_at: datetime
