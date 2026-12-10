"""SQLAlchemy implementation of `AuditLogRepository` (append-only, immutable).

`save` is `add` + `flush` (like ReplayJob) — never `merge`, never update/delete. The
port exposes no mutation beyond the append, and in production the app's DB role is
granted INSERT/SELECT but not UPDATE/DELETE on `audit_logs`, so the trail is immutable
by construction. The listing is workspace-scoped, newest-first, and served by the
`(workspace_id, created_at DESC)` index.
"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.audit_log import AuditLog
from domain.repositories.audit_log_repository import AuditLogRepository
from infrastructure.database.models import AuditLogModel
from infrastructure.database.repositories.mappers import (
    audit_log_to_domain,
    audit_log_to_model,
)


class SqlAlchemyAuditLogRepository(AuditLogRepository):
    """Persists `AuditLog` rows append-only. Never commits — the request boundary does."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def save(self, audit_log: AuditLog) -> None:
        self._session.add(audit_log_to_model(audit_log))
        await self._session.flush()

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
    ) -> list[AuditLog]:
        stmt = select(AuditLogModel).where(AuditLogModel.workspace_id == workspace_id)
        if action is not None:
            stmt = stmt.where(AuditLogModel.action == action)
        if resource_type is not None:
            stmt = stmt.where(AuditLogModel.resource_type == resource_type)
        # `created_at` is timestamptz; asyncpg encodes a NAIVE bound as the host's LOCAL
        # time, which would silently shift the filter by the deployment's UTC offset. The
        # whole app is UTC (datetime.now(UTC) everywhere), so read a naive bound as UTC —
        # deterministic regardless of the container's timezone.
        if since is not None:
            if since.tzinfo is None:
                since = since.replace(tzinfo=UTC)
            stmt = stmt.where(AuditLogModel.created_at >= since)
        if until is not None:
            if until.tzinfo is None:
                until = until.replace(tzinfo=UTC)
            stmt = stmt.where(AuditLogModel.created_at < until)
        # `id` is the tiebreaker so LIMIT/OFFSET pages can't duplicate or skip rows
        # when two audits share a created_at (created_at alone is a non-total order).
        stmt = (
            stmt.order_by(AuditLogModel.created_at.desc(), AuditLogModel.id)
            .limit(limit)
            .offset(offset)
        )
        models = (await self._session.scalars(stmt)).all()
        return [audit_log_to_domain(m) for m in models]
