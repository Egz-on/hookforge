"""SQLAlchemy implementation of `ReplayJobRepository` (append-only audit trail)."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.replay_job import ReplayJob
from domain.repositories.replay_job_repository import ReplayJobRepository
from infrastructure.database.models import ReplayJobModel
from infrastructure.database.repositories.mappers import (
    replay_job_to_domain,
    replay_job_to_model,
)


class SqlAlchemyReplayJobRepository(ReplayJobRepository):
    """Persists `ReplayJob` audit records. Never commits — the boundary does."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def save(self, replay_job: ReplayJob) -> None:
        self._session.add(replay_job_to_model(replay_job))
        await self._session.flush()

    async def get_by_id(self, replay_job_id: UUID) -> ReplayJob | None:
        model = await self._session.get(ReplayJobModel, replay_job_id)
        return replay_job_to_domain(model) if model is not None else None

    async def list_by_workspace(self, workspace_id: UUID) -> list[ReplayJob]:
        stmt = (
            select(ReplayJobModel)
            .where(ReplayJobModel.workspace_id == workspace_id)
            .order_by(ReplayJobModel.created_at.desc())
        )
        models = (await self._session.scalars(stmt)).all()
        return [replay_job_to_domain(m) for m in models]
