"""DTOs for audit logging (dataclasses — Pydantic stays in presentation).

`AuditContext` is the carrier that threads transport facts (who acted, from which
IP) into audited use cases WITHOUT leaking the HTTP `Request` into the application
layer. It is sourced in presentation (`request.client.host`) and passed as data —
see faza6 Decision #10 / §J.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from uuid import UUID


@dataclass(frozen=True, slots=True)
class AuditContext:
    actor_user_id: UUID
    ip_address: str | None = None


@dataclass(frozen=True, slots=True)
class AuditLogView:
    """Read model for the audit-log listing — a flat projection of an AuditLog."""

    id: UUID
    workspace_id: UUID
    actor_user_id: UUID
    action: str
    resource_type: str
    resource_id: UUID | None
    metadata: dict[str, Any] = field(hash=False)  # unhashable — excluded from __hash__
    ip_address: str | None
    created_at: datetime
