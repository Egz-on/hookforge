"""Audit-log router — the workspace-scoped, newest-first audit trail (admin-only).

Read-only and JWT-only: rows are written by each mutating use case, never here.
Supports filtering by action / resource type / date range, with pagination.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from application.dtos.auth_dtos import AuthContext
from application.use_cases.audit_log_use_cases import AuditLogUseCases
from domain.entities.workspace_member import Role
from presentation.api.v1.schemas.audit_schemas import AuditLogItem
from presentation.dependencies.providers import get_audit_log_use_cases
from presentation.dependencies.rbac import require_workspace_role

router = APIRouter(prefix="/workspaces/{workspace_id}/audit-logs", tags=["audit"])

_require_admin = require_workspace_role(Role.ADMIN)


@router.get("", response_model=list[AuditLogItem])
async def list_audit_logs(
    workspace_id: UUID,
    action: str | None = Query(default=None),
    resource_type: str | None = Query(default=None),
    since: datetime | None = Query(default=None),
    until: datetime | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    context: AuthContext = Depends(_require_admin),
    audit_logs: AuditLogUseCases = Depends(get_audit_log_use_cases),
) -> list[AuditLogItem]:
    views = await audit_logs.list(
        workspace_id,
        action=action,
        resource_type=resource_type,
        since=since,
        until=until,
        limit=limit,
        offset=offset,
    )
    return [
        AuditLogItem(
            id=v.id,
            workspace_id=v.workspace_id,
            actor_user_id=v.actor_user_id,
            action=v.action,
            resource_type=v.resource_type,
            resource_id=v.resource_id,
            metadata=v.metadata,
            ip_address=v.ip_address,
            created_at=v.created_at,
        )
        for v in views
    ]
