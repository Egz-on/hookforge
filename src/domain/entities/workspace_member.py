"""WorkspaceMember entity with the Role value object for RBAC.

A WorkspaceMember is the M:N link between a user and a workspace, carrying the
role that user holds there. Its identity is the composite natural key
`(workspace_id, user_id)` — it deliberately has **no** surrogate `id` (erd.md §5),
mirroring EndpointSubscription: a UUID key would let the same user be added twice
and defeat the uniqueness that invitation-acceptance idempotency relies on.

The Role VO lives in this file (like AlertChannel does for AlertRule) and owns the
role hierarchy used by the RBAC gate; the "can't remove/demote the owner" rule is
data-dependent (it needs the workspace's owner_id) and lives in the use case, not here.
"""

from dataclasses import dataclass, field
from datetime import datetime, UTC
from enum import StrEnum
from uuid import UUID

from domain.common.constants import MembershipDefaults
from domain.exceptions.domain_exceptions import (
    InsufficientRoleError,
    InvalidRoleError,
)


class Role(StrEnum):
    """A member's role in a workspace, stored as a plain string (no migration to
    add one). Ranked viewer < member < admin < owner via MembershipDefaults so the
    `require_role` gate and use-case guards share one ordering.
    """

    OWNER = "owner"
    ADMIN = "admin"
    MEMBER = "member"
    VIEWER = "viewer"

    @classmethod
    def parse(cls, value: str) -> "Role":
        """Safe constructor: an unknown value raises the domain InvalidRoleError
        (422) instead of a bare stdlib ValueError leaking out of the use case."""
        try:
            return cls(value)
        except ValueError:
            raise InvalidRoleError(value) from None

    def can_act_as(self, minimum: "Role") -> bool:
        """True when this role is at least as privileged as `minimum`.

        The single primitive behind the RBAC gate: `require_role(min_role)` and any
        use-case guard both reduce to `role.can_act_as(min_role)`.
        """
        order = MembershipDefaults.ROLE_ORDER
        return order.index(self.value) >= order.index(minimum.value)


@dataclass
class WorkspaceMember:
    # Composite natural key (workspace_id, user_id) — no surrogate `id`; the audit
    # field with a default follows the required identity/role fields (dataclass rule).
    workspace_id: UUID
    user_id: UUID
    role: Role
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))

    def change_role(self, new_role: Role) -> None:
        self.role = new_role

    def ensure_can_manage_members(self) -> None:
        """Guard: only admin+ may manage members/invitations. Raises InsufficientRoleError."""
        if not self.role.can_act_as(Role.ADMIN):
            raise InsufficientRoleError(
                f"Role '{self.role}' cannot manage workspace members"
            )
