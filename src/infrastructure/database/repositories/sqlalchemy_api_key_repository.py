"""SQLAlchemy implementation of `ApiKeyRepository`."""

from __future__ import annotations

from uuid import UUID
from datetime import datetime

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.api_key import ApiKey
from domain.repositories.api_key_repository import ApiKeyRepository
from infrastructure.database.models import ApiKeyModel
from infrastructure.database.repositories.mappers import (
    api_key_to_domain,
    api_key_to_model,
)


class SqlAlchemyApiKeyRepository(ApiKeyRepository):
    """Persists `ApiKey` entities. Never commits — the request boundary does."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def save(self, api_key: ApiKey) -> None:
        await self._session.merge(api_key_to_model(api_key))

    async def get_by_hash(self, key_hash: str) -> ApiKey | None:
        # Critical auth path: indexed unique lookup on key_hash.
        stmt = select(ApiKeyModel).where(ApiKeyModel.key_hash == key_hash)
        model = await self._session.scalar(stmt)
        return api_key_to_domain(model) if model is not None else None

    async def get_by_id(self, api_key_id: UUID) -> ApiKey | None:
        model = await self._session.get(ApiKeyModel, api_key_id, populate_existing=True)
        return api_key_to_domain(model) if model is not None else None

    async def get_by_workspace_id(self, workspace_id: UUID) -> list[ApiKey]:
        stmt = select(ApiKeyModel).where(ApiKeyModel.workspace_id == workspace_id)
        models = (await self._session.scalars(stmt)).all()
        return [api_key_to_domain(m) for m in models]

    async def record_usage(self, api_key_id: UUID, used_at: datetime) -> None:
        await self._session.execute(
            update(ApiKeyModel)
            .where(ApiKeyModel.id == api_key_id, ApiKeyModel.is_active.is_(True))
            .values(last_used_at=used_at)
        )
