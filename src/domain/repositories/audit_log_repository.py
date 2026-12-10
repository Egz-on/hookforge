from __future__ import annotations
from abc import ABC, abstractmethod
from datetime import datetime
from uuid import UUID

from domain.entities.audit_log import AuditLog


class AuditLogRepository(ABC):
    """Append-only store of audited actions.

    Deliberately exposes only `save` and a scoped read: there is **no** update or
    delete, so the trail is immutable at the port level (and, in production, backed
    by a DB grant lacking UPDATE/DELETE on `audit_logs`).
    """

    @abstractmethod
    async def save(self, audit_log: AuditLog) -> None: ...

    @abstractmethod
    async def list_by_workspace(
        self,
        workspace_id: UUID,
        *,
        action: str | None = None,
        resource_type: str | None = None,
        since: datetime | None = None,
        until: datetime | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[AuditLog]: ...

    # Backs GET /audit-logs: workspace-scoped, newest first, with optional
    # action/resource/date filters and pagination — served by the
    # (workspace_id, created_at DESC) index. No update/delete exists by design.
