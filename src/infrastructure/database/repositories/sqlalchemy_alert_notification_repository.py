"""SQLAlchemy implementation of `AlertNotificationRepository` (append-only ledger)."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from domain.entities.alert_notification import (
    AlertNotification,
    AlertNotificationStatus,
)
from domain.repositories.alert_notification_repository import (
    AlertNotificationRepository,
)
from infrastructure.database.models import (
    AlertDestinationCooldownModel,
    AlertNotificationModel,
    AlertRuleModel,
)
from infrastructure.database.repositories.mappers import (
    alert_notification_to_domain,
    alert_notification_to_model,
)


class SqlAlchemyAlertNotificationRepository(AlertNotificationRepository):
    """Append-only notification log. Never commits — the boundary does."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def save(self, alert_notification: AlertNotification) -> None:
        self._session.add(alert_notification_to_model(alert_notification))
        await self._session.flush()

    async def list_by_rule(self, alert_rule_id: UUID) -> list[AlertNotification]:
        stmt = (
            select(AlertNotificationModel)
            .where(AlertNotificationModel.alert_rule_id == alert_rule_id)
            .order_by(AlertNotificationModel.sent_at)
        )
        models = (await self._session.scalars(stmt)).all()
        return [alert_notification_to_domain(m) for m in models]

    async def has_for_rule(self, alert_rule_id: UUID) -> bool:
        return bool(
            await self._session.scalar(
                select(AlertNotificationModel.id)
                .where(AlertNotificationModel.alert_rule_id == alert_rule_id)
                .limit(1)
            )
        )

    async def list_by_workspace(
        self, workspace_id: UUID, *, limit: int = 50, offset: int = 0
    ) -> list[AlertNotification]:
        # Scoped via the owning rule's workspace (notifications carry no workspace_id).
        # Paginated newest-first; id is the tiebreaker so equal sent_at values page
        # deterministically.
        stmt = (
            select(AlertNotificationModel)
            .join(
                AlertRuleModel,
                AlertNotificationModel.alert_rule_id == AlertRuleModel.id,
            )
            .where(AlertRuleModel.workspace_id == workspace_id)
            .order_by(AlertNotificationModel.sent_at.desc(), AlertNotificationModel.id)
            .limit(limit)
            .offset(offset)
        )
        models = (await self._session.scalars(stmt)).all()
        return [alert_notification_to_domain(m) for m in models]

    async def last_sent_for_rule(self, alert_rule_id: UUID) -> datetime | None:
        # Cooldown is keyed on the last SUCCESSFUL send: a FAILED attempt is audited
        # but must not suppress the next tick's retry.
        stmt = select(func.max(AlertNotificationModel.sent_at)).where(
            AlertNotificationModel.alert_rule_id == alert_rule_id,
            AlertNotificationModel.status == AlertNotificationStatus.SENT.value,
        )
        return await self._session.scalar(stmt)

    async def last_sent_for_destination(
        self, workspace_id: UUID, channel: str, destination: str
    ) -> datetime | None:
        return await self._session.scalar(
            select(AlertDestinationCooldownModel.last_sent_at).where(
                AlertDestinationCooldownModel.workspace_id == workspace_id,
                AlertDestinationCooldownModel.channel == channel,
                AlertDestinationCooldownModel.destination == destination.casefold(),
            )
        )

    async def record_destination_sent(
        self, workspace_id: UUID, channel: str, destination: str, sent_at: datetime
    ) -> None:
        stmt = insert(AlertDestinationCooldownModel).values(
            workspace_id=workspace_id,
            channel=channel,
            destination=destination.casefold(),
            last_sent_at=sent_at,
        )
        await self._session.execute(
            stmt.on_conflict_do_update(
                index_elements=["workspace_id", "channel", "destination"],
                set_={
                    "last_sent_at": func.greatest(
                        AlertDestinationCooldownModel.last_sent_at,
                        stmt.excluded.last_sent_at,
                    )
                },
            )
        )
