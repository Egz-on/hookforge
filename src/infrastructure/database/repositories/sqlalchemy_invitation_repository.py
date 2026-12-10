"""SQLAlchemy implementation of `InvitationRepository`.

`token_hash` is the sole uniqueness (erd.md §5) and is a 256-bit random digest, so a
collision is not a real failure mode to translate — `save` is a plain `merge` like
the other mutable repos. `get_by_token_hash` is the accept-flow lookup (indexed on
the unique `token_hash`). Revocation is a hard `delete` of the row; the audit log
carries the durable record.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.invitation import Invitation
from domain.repositories.invitation_repository import InvitationRepository
from infrastructure.database.models import InvitationModel
from infrastructure.database.repositories.mappers import (
    invitation_to_domain,
    invitation_to_model,
)


class SqlAlchemyInvitationRepository(InvitationRepository):
    """Persists `Invitation` rows. Never commits — the request boundary does."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def save(self, invitation: Invitation) -> None:
        await self._session.merge(invitation_to_model(invitation))

    async def get_by_id(self, invitation_id: UUID) -> Invitation | None:
        model = await self._session.get(InvitationModel, invitation_id)
        return invitation_to_domain(model) if model is not None else None

    async def get_by_token_hash(self, token_hash: str) -> Invitation | None:
        # Indexed unique lookup on token_hash — the accept-flow entry point.
        stmt = (
            select(InvitationModel)
            .where(InvitationModel.token_hash == token_hash)
            .with_for_update()
        )
        model = await self._session.scalar(stmt)
        return invitation_to_domain(model) if model is not None else None

    async def list_by_workspace(self, workspace_id: UUID) -> list[Invitation]:
        stmt = (
            select(InvitationModel)
            .where(InvitationModel.workspace_id == workspace_id)
            .order_by(InvitationModel.created_at.desc())
        )
        models = (await self._session.scalars(stmt)).all()
        return [invitation_to_domain(m) for m in models]

    async def delete(self, invitation_id: UUID) -> None:
        model = await self._session.get(InvitationModel, invitation_id)
        if model is not None:
            await self._session.delete(model)
            await self._session.flush()
