"""SQLAlchemy implementation of `WebhookMessageRepository`.

Anti-corruption on the idempotency backstop: the partial unique index
(workspace_id, idempotency_key) rejects the loser of a dispatch race with an
`IntegrityError`; that library type never leaks upward — it is translated into
the domain's `DuplicateIdempotencyKeyError` here.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.webhook_message import WebhookMessage
from domain.exceptions.domain_exceptions import DuplicateIdempotencyKeyError
from domain.repositories.webhook_message_repository import WebhookMessageRepository
from infrastructure.database.models import WebhookMessageModel
from infrastructure.database.repositories.mappers import (
    webhook_message_to_domain,
    webhook_message_to_model,
)


class SqlAlchemyWebhookMessageRepository(WebhookMessageRepository):
    """Persists `WebhookMessage` entities. Never commits — the request boundary does."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def save(self, webhook_message: WebhookMessage) -> None:
        # The write runs inside a SAVEPOINT (begin_nested) and is flushed
        # immediately: a UK violation must surface HERE — where DispatchEvent can
        # catch it — not at the request-boundary commit. The savepoint confines
        # the failed INSERT so the session stays usable for the winner lookup.
        try:
            async with self._session.begin_nested():
                await self._session.merge(webhook_message_to_model(webhook_message))
                await self._session.flush()
        except IntegrityError as exc:
            if "idempotency" not in str(exc.orig):
                raise  # a different constraint failed — don't mislabel it
            raise DuplicateIdempotencyKeyError() from exc

    async def get_by_id(self, webhook_message_id: UUID) -> WebhookMessage | None:
        model = await self._session.get(WebhookMessageModel, webhook_message_id)
        return webhook_message_to_domain(model) if model is not None else None

    async def get_by_idempotency_key(
        self, workspace_id: UUID, idempotency_key: str
    ) -> WebhookMessage | None:
        stmt = select(WebhookMessageModel).where(
            WebhookMessageModel.workspace_id == workspace_id,
            WebhookMessageModel.idempotency_key == idempotency_key,
        )
        model = await self._session.scalar(stmt)
        return webhook_message_to_domain(model) if model is not None else None
