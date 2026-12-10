"""SQLAlchemy implementation of `WorkspaceMemberRepository`.

Anti-corruption on the composite `(workspace_id, user_id)` unique key: a genuine
concurrent insert (two accepts of one invite racing) is rejected with an
`IntegrityError`; that library type never leaks upward — it is translated into the
domain's `DuplicateWorkspaceMemberError` here (the accept flow catches it as a
no-op). `get` is the per-request membership verification (the Phase-6 trust boundary).
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.workspace_member import WorkspaceMember
from domain.exceptions.domain_exceptions import DuplicateWorkspaceMemberError
from domain.repositories.workspace_member_repository import WorkspaceMemberRepository
from infrastructure.database.models import WorkspaceMemberModel
from infrastructure.database.repositories.mappers import (
    workspace_member_to_domain,
    workspace_member_to_model,
)


class SqlAlchemyWorkspaceMemberRepository(WorkspaceMemberRepository):
    """Persists `WorkspaceMember` rows. Never commits — the request boundary does."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def save(self, member: WorkspaceMember) -> None:
        # `merge` upserts on the composite PK (re-saving a member changes only the
        # role). The write runs in a SAVEPOINT and is flushed immediately so a UK
        # violation surfaces HERE — where the accept use case can catch it — not at
        # the request-boundary commit; the savepoint confines the failed INSERT so
        # the session stays usable.
        try:
            async with self._session.begin_nested():
                await self._session.merge(workspace_member_to_model(member))
                await self._session.flush()
        except IntegrityError as exc:
            # The composite PK is the ONLY unique constraint; a different integrity
            # failure (e.g. an FK to a concurrently-deleted workspace/user) must not be
            # mislabeled as a duplicate — else the accept flow silently "succeeds" with
            # no row written. Only translate the actual PK violation.
            if "workspace_members_pkey" not in str(exc.orig):
                raise
            raise DuplicateWorkspaceMemberError() from exc

    async def get(self, workspace_id: UUID, user_id: UUID) -> WorkspaceMember | None:
        # Composite-PK lookup: the key is the (workspace_id, user_id) tuple.
        model = await self._session.get(
            WorkspaceMemberModel, (workspace_id, user_id), populate_existing=True
        )
        return workspace_member_to_domain(model) if model is not None else None

    async def list_by_workspace(self, workspace_id: UUID) -> list[WorkspaceMember]:
        stmt = (
            select(WorkspaceMemberModel)
            .where(WorkspaceMemberModel.workspace_id == workspace_id)
            .order_by(WorkspaceMemberModel.created_at)
        )
        models = (await self._session.scalars(stmt)).all()
        return [workspace_member_to_domain(m) for m in models]

    async def list_for_user(self, user_id: UUID) -> list[WorkspaceMember]:
        stmt = select(WorkspaceMemberModel).where(
            WorkspaceMemberModel.user_id == user_id
        )
        models = (await self._session.scalars(stmt)).all()
        return [workspace_member_to_domain(m) for m in models]

    async def delete(self, workspace_id: UUID, user_id: UUID) -> None:
        model = await self._session.get(WorkspaceMemberModel, (workspace_id, user_id))
        if model is not None:
            await self._session.delete(model)
            await self._session.flush()
