"""SQLAlchemy implementation of `UserRepository`."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.user import Email, User
from domain.repositories.user_repository import UserRepository
from infrastructure.database.models import UserModel
from infrastructure.database.repositories.mappers import user_to_domain, user_to_model


class SqlAlchemyUserRepository(UserRepository):
    """Persists `User` entities. Never commits — the request boundary does."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def save(self, user: User) -> None:
        # merge = upsert: with Approach A we build a fresh detached model each
        # time, so `add` would clash on an existing PK.
        await self._session.merge(user_to_model(user))

    async def get_by_id(self, user_id: UUID) -> User | None:
        model = await self._session.get(UserModel, user_id)
        return user_to_domain(model) if model is not None else None

    async def get_by_email(self, email: Email) -> User | None:
        stmt = select(UserModel).where(UserModel.email == email.value)
        model = await self._session.scalar(stmt)
        return user_to_domain(model) if model is not None else None
