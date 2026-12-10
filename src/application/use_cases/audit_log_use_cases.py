"""Audit log use cases — the workspace-scoped, newest-first read of the audit trail.

Read-only: audit rows are written by each mutating use case (via RecordAudit), never
here. Role-gating (admin+) is enforced at presentation; this use case performs only
the scoped read and maps to the view.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from application.dtos.audit_dtos import AuditLogView
from domain.repositories.audit_log_repository import AuditLogRepository


class AuditLogUseCases:
    def __init__(self, audit_logs: AuditLogRepository) -> None:
        self._audit_logs = audit_logs

    async def list(
        self,
        workspace_id: UUID,
        *,
        action: str | None = None,
        resource_type: str | None = None,
        since: datetime | None = None,
        until: datetime | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[AuditLogView]:
        logs = await self._audit_logs.list_by_workspace(
            workspace_id,
            action=action,
            resource_type=resource_type,
            since=since,
            until=until,
            limit=limit,
            offset=offset,
        )
        return [
            AuditLogView(
                id=log.id,
                workspace_id=log.workspace_id,
                actor_user_id=log.actor_user_id,
                action=log.action,
                resource_type=log.resource_type,
                resource_id=log.resource_id,
                metadata=log.metadata,
                ip_address=log.ip_address,
                created_at=log.created_at,
            )
            for log in logs
        ]
