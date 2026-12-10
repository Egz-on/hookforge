"""Invitation entity — an email invite to join a workspace with a given role.

Modelled exactly as erd.md §5 defines it: `{id, workspace_id, email, role,
token_hash UK, expires_at, created_at}`. There is deliberately **no** `status` or
`accepted_at` column — expiry (not a flag) invalidates an invite, and
double-redemption is prevented by the `workspace_members` unique key, not a status
transition. The raw token is emailed once; only its sha256 (`token_hash`) is stored.
"""

from dataclasses import dataclass, field
from datetime import datetime, UTC
from uuid import UUID, uuid4

from domain.entities.user import Email
from domain.entities.workspace_member import Role
from domain.exceptions.domain_exceptions import InvitationExpiredError


@dataclass
class Invitation:
    # Required fields first; identity/audit fields with defaults follow (dataclass rule).
    workspace_id: UUID
    email: Email
    role: Role
    token_hash: str
    expires_at: datetime
    id: UUID = field(default_factory=uuid4)
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))

    def is_expired(self, now: datetime) -> bool:
        return now >= self.expires_at

    def ensure_valid(self, now: datetime) -> None:
        """Guard for the accept flow: reject an expired invitation. Raises InvitationExpiredError."""
        if self.is_expired(now):
            raise InvitationExpiredError(
                f"Invitation {self.id} expired at {self.expires_at.isoformat()}"
            )
