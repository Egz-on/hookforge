"""RecordAudit — the shared audit write-path composed by every audited use case.

There is no cross-cutting interceptor: each mutating use case explicitly records its
action (faza6 §G), so coverage is exactly the set of call sites that opt in. This
helper centralises the one mapping every call site would otherwise duplicate —
AuditContext (actor + ip) plus the action's resource/metadata -> an append-only
AuditLog row.

Unlike the pure no-I/O services in this package (e.g. SignatureService), RecordAudit
performs the append-only persist through the injected AuditLogRepository; it holds no
business decision. It lives in `services/` because it is reused by >=2 use cases
(member + invitation, and the CRUD use cases once retrofitted) — the graduation
criterion for an application service. The write rides the request's single
AsyncSession, so audit and effect commit atomically at the boundary.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from application.dtos.audit_dtos import AuditContext
from domain.entities.audit_log import AuditLog
from domain.repositories.audit_log_repository import AuditLogRepository


class RecordAudit:
    def __init__(self, audit_logs: AuditLogRepository) -> None:
        self._audit_logs = audit_logs

    async def record(
        self,
        context: AuditContext,
        *,
        workspace_id: UUID,
        action: str,
        resource_type: str,
        resource_id: UUID | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        await self._audit_logs.save(
            AuditLog(
                workspace_id=workspace_id,
                actor_user_id=context.actor_user_id,
                action=action,
                resource_type=resource_type,
                resource_id=resource_id,
                metadata=metadata or {},
                ip_address=context.ip_address,
            )
        )
