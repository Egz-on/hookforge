"""AuditLog entity — an immutable record of a state-changing action.

Generalizes ReplayJob (the phase's append-only precedent) into a workspace-wide
audit trail: who did what, to which resource, from where. erd.md §5 splits the
target into `resource_type` + `resource_id` (not a single "target") and gives the
row a surrogate `id`. Behavior-free and written once — the repo exposes no
update/delete, and in production the DB role lacks UPDATE/DELETE on the table.

`metadata` holds ids/counts/urls, never payloads or secrets; `ip_address` is a
transport fact threaded in from presentation (kept a plain `str` so the mapper
never juggles asyncpg `ipaddress` objects).
"""

from dataclasses import dataclass, field
from datetime import datetime, UTC
from typing import Any
from uuid import UUID, uuid4


@dataclass
class AuditLog:
    # Required fields first; the nullable/defaulted and identity/audit fields follow
    # (dataclass rule). `resource_id` is nullable (a workspace-level action has no
    # single resource); `ip_address` is nullable (a non-HTTP actor has none).
    workspace_id: UUID
    actor_user_id: UUID
    action: str
    resource_type: str
    resource_id: UUID | None = None
    metadata: dict[str, Any] = field(default_factory=dict)
    ip_address: str | None = None
    id: UUID = field(default_factory=uuid4)
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))
