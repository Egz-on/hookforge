"""SQLAlchemy implementation of `WorkspaceRepository`."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.workspace import Workspace
from domain.repositories.workspace_repository import WorkspaceRepository
from infrastructure.database.models import WorkspaceModel
from infrastructure.database.repositories.mappers import (
    workspace_to_domain,
    workspace_to_model,
)


class SqlAlchemyWorkspaceRepository(WorkspaceRepository):
    """Persists `Workspace` entities. Shares the session with the user repo so
    register (user + workspace) is one atomic transaction."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def save(self, workspace: Workspace) -> None:
        await self._session.merge(workspace_to_model(workspace))

    async def get_by_id(self, workspace_id: UUID) -> Workspace | None:
        model = await self._session.get(WorkspaceModel, workspace_id)
        return workspace_to_domain(model) if model is not None else None

    async def get_for_update(self, workspace_id: UUID) -> Workspace | None:
        model = await self._session.get(
            WorkspaceModel, workspace_id, with_for_update=True, populate_existing=True
        )
        return workspace_to_domain(model) if model is not None else None

    async def get_by_owner(self, owner_id: UUID) -> Workspace | None:
        stmt = select(WorkspaceModel).where(WorkspaceModel.owner_id == owner_id)
        model = await self._session.scalar(stmt)
        return workspace_to_domain(model) if model is not None else None
