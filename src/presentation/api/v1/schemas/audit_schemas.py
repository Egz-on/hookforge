"""Response schemas for the audit-log router (read-only, admin-only)."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel


class AuditLogItem(BaseModel):
    id: UUID
    workspace_id: UUID
    actor_user_id: UUID
    action: str
    resource_type: str
    resource_id: UUID | None
    metadata: dict[str, Any]
    ip_address: str | None
    created_at: datetime
