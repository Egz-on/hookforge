"""SQLAlchemy implementation of `AlertRuleRepository`."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.alert_rule import AlertRule
from domain.repositories.alert_rule_repository import AlertRuleRepository
from infrastructure.database.models import AlertRuleModel
from infrastructure.database.repositories.mappers import (
    alert_rule_to_domain,
    alert_rule_to_model,
)


class SqlAlchemyAlertRuleRepository(AlertRuleRepository):
    """Persists `AlertRule` aggregates. Never commits — the boundary does."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def save(self, alert_rule: AlertRule) -> None:
        await self._session.merge(alert_rule_to_model(alert_rule))
        await self._session.flush()

    async def get_by_id(self, alert_rule_id: UUID) -> AlertRule | None:
        # Evaluators re-read after acquiring the workspace lock. Refresh even if
        # this session loaded the rule before waiting for a concurrent edit.
        model = await self._session.get(
            AlertRuleModel, alert_rule_id, populate_existing=True
        )
        return alert_rule_to_domain(model) if model is not None else None

    async def get_by_workspace_id(self, workspace_id: UUID) -> list[AlertRule]:
        stmt = select(AlertRuleModel).where(AlertRuleModel.workspace_id == workspace_id)
        models = (await self._session.scalars(stmt)).all()
        return [alert_rule_to_domain(m) for m in models]

    async def get_all_active(self) -> list[AlertRule]:
        stmt = select(AlertRuleModel).where(AlertRuleModel.is_active.is_(True))
        models = (await self._session.scalars(stmt)).all()
        return [alert_rule_to_domain(m) for m in models]

    async def count_by_workspace(self, workspace_id: UUID) -> int:
        stmt = select(func.count()).where(AlertRuleModel.workspace_id == workspace_id)
        return int((await self._session.scalar(stmt)) or 0)

    async def get_active_for_endpoint(
        self, workspace_id: UUID, endpoint_id: UUID
    ) -> list[AlertRule]:
        # An endpoint is covered by its own rules AND workspace-wide rules (endpoint_id NULL).
        stmt = select(AlertRuleModel).where(
            AlertRuleModel.workspace_id == workspace_id,
            AlertRuleModel.is_active.is_(True),
            or_(
                AlertRuleModel.endpoint_id == endpoint_id,
                AlertRuleModel.endpoint_id.is_(None),
            ),
        )
        models = (await self._session.scalars(stmt)).all()
        return [alert_rule_to_domain(m) for m in models]

    async def delete(self, alert_rule_id: UUID) -> None:
        await self._session.execute(
            delete(AlertRuleModel).where(AlertRuleModel.id == alert_rule_id)
        )
        await self._session.flush()
