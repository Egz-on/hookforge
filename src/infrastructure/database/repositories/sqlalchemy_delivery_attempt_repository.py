"""SQLAlchemy implementation of `DeliveryAttemptRepository`."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.delivery_attempt import DeliveryAttempt
from domain.repositories.delivery_attempt_repository import DeliveryAttemptRepository
from infrastructure.database.models import DeliveryAttemptModel
from infrastructure.database.repositories.mappers import (
    delivery_attempt_to_domain,
    delivery_attempt_to_model,
)


class SqlAlchemyDeliveryAttemptRepository(DeliveryAttemptRepository):
    """Persists `DeliveryAttempt` log rows. Never commits — the boundary does."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def save(self, delivery_attempt: DeliveryAttempt) -> None:
        # Append-only log: plain INSERT (`add`), not merge — rows never change.
        self._session.add(delivery_attempt_to_model(delivery_attempt))

    async def get_by_message_delivery_id(
        self, message_delivery_id: UUID
    ) -> list[DeliveryAttempt]:
        # Ordered history over the (message_delivery_id, attempt_number) index.
        stmt = (
            select(DeliveryAttemptModel)
            .where(DeliveryAttemptModel.message_delivery_id == message_delivery_id)
            .order_by(DeliveryAttemptModel.attempt_number)
        )
        models = (await self._session.scalars(stmt)).all()
        return [delivery_attempt_to_domain(m) for m in models]
