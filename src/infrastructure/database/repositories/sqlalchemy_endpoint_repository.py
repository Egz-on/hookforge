"""SQLAlchemy implementation of `EndpointRepository`.

The Endpoint aggregate spans two tables: `endpoints` plus the normalized
`endpoint_subscriptions` rows that back the entity's `event_types` list. `save`
replaces the subscription rows wholesale (delete + insert inside the ambient
transaction) — simple, correct, and the lists are tiny.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import case, delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.endpoint import Endpoint, EventType
from domain.exceptions.domain_exceptions import EndpointInUseError
from domain.repositories.endpoint_repository import EndpointRepository
from infrastructure.database.models import EndpointModel, EndpointSubscriptionModel
from infrastructure.database.repositories.mappers import (
    endpoint_subscription_models,
    endpoint_to_domain,
    endpoint_to_model,
)


class SqlAlchemyEndpointRepository(EndpointRepository):
    """Persists `Endpoint` aggregates. Never commits — the request boundary does."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def save(self, endpoint: Endpoint) -> None:
        await self._session.merge(endpoint_to_model(endpoint))
        # Replace the subscription rows to mirror the aggregate's current list.
        await self._session.execute(
            delete(EndpointSubscriptionModel).where(
                EndpointSubscriptionModel.endpoint_id == endpoint.id
            )
        )
        self._session.add_all(endpoint_subscription_models(endpoint))

    async def get_by_id(self, endpoint_id: UUID) -> Endpoint | None:
        model = await self._session.get(EndpointModel, endpoint_id)
        if model is None:
            return None
        types_by_endpoint = await self._event_types_for([endpoint_id])
        return endpoint_to_domain(model, types_by_endpoint[endpoint_id])

    async def get_by_workspace_id(self, workspace_id: UUID) -> list[Endpoint]:
        stmt = select(EndpointModel).where(EndpointModel.workspace_id == workspace_id)
        models = (await self._session.scalars(stmt)).all()
        types_by_endpoint = await self._event_types_for([m.id for m in models])
        return [endpoint_to_domain(m, types_by_endpoint[m.id]) for m in models]

    async def count_active(self) -> int:
        # Global (all workspaces) count for the active_endpoints_count gauge — no
        # workspace scope by design (the gauge carries no workspace label, faza6 §K).
        stmt = select(func.count()).where(EndpointModel.is_active.is_(True))
        return int((await self._session.scalar(stmt)) or 0)

    async def count_by_workspace(self, workspace_id: UUID) -> int:
        stmt = select(func.count()).where(EndpointModel.workspace_id == workspace_id)
        return int((await self._session.scalar(stmt)) or 0)

    async def get_active_by_event_type(
        self, workspace_id: UUID, event_type: EventType
    ) -> list[Endpoint]:
        # The fan-out query: indexed JOIN, workspace-scoped (tenant isolation),
        # active endpoints only.
        stmt = (
            select(EndpointModel)
            .join(
                EndpointSubscriptionModel,
                EndpointSubscriptionModel.endpoint_id == EndpointModel.id,
            )
            .where(
                EndpointSubscriptionModel.event_type == event_type.value,
                EndpointModel.workspace_id == workspace_id,
                EndpointModel.is_active.is_(True),
            )
        )
        models = (await self._session.scalars(stmt)).all()
        # Rebuild each aggregate's FULL subscription list (not just the matched row).
        types_by_endpoint = await self._event_types_for([m.id for m in models])
        return [endpoint_to_domain(m, types_by_endpoint[m.id]) for m in models]

    async def delete(self, endpoint_id: UUID) -> None:
        # Subscriptions go via ON DELETE CASCADE (pure aggregate parts), but
        # message_deliveries.endpoint_id is RESTRICT — delivery history is audit
        # data. Translate the FK violation into a domain error (409) so the raw
        # IntegrityError never leaks upward (anti-corruption); the SAVEPOINT keeps
        # the session usable after the aborted statement.
        try:
            async with self._session.begin_nested():
                await self._session.execute(
                    delete(EndpointModel).where(EndpointModel.id == endpoint_id)
                )
        except IntegrityError as exc:
            raise EndpointInUseError() from exc

    async def record_delivery_failure(
        self, endpoint_id: UUID, max_failure_count: int
    ) -> None:
        # Atomic: increment the counter and trip the breaker in one UPDATE.
        # `is_active AND (new_count < max)` only ever flips active -> inactive,
        # so a user's manual deactivate is never resurrected, and concurrent
        # failures cannot lose an increment (read-modify-write in the DB).
        new_count = EndpointModel.failure_count + 1
        await self._session.execute(
            update(EndpointModel)
            .where(EndpointModel.id == endpoint_id)
            .values(
                failure_count=new_count,
                is_active=case(
                    (new_count >= max_failure_count, False),
                    else_=EndpointModel.is_active,
                ),
            )
        )

    async def reset_failure_count(self, endpoint_id: UUID) -> None:
        await self._session.execute(
            update(EndpointModel)
            .where(
                EndpointModel.id == endpoint_id,
                EndpointModel.failure_count != 0,  # skip a pointless write
            )
            .values(failure_count=0)
        )

    async def _event_types_for(
        self, endpoint_ids: Sequence[UUID]
    ) -> dict[UUID, list[str]]:
        """One query for all subscription rows of the given endpoints, grouped."""
        grouped: dict[UUID, list[str]] = defaultdict(list)
        if not endpoint_ids:
            return grouped
        stmt = select(
            EndpointSubscriptionModel.endpoint_id,
            EndpointSubscriptionModel.event_type,
        ).where(EndpointSubscriptionModel.endpoint_id.in_(endpoint_ids))
        for endpoint_id, event_type in (await self._session.execute(stmt)).all():
            grouped[endpoint_id].append(event_type)
        return grouped
