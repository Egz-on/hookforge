from __future__ import annotations
from abc import ABC, abstractmethod
from datetime import datetime
from uuid import UUID

from domain.entities.alert_notification import AlertNotification


class AlertNotificationRepository(ABC):
    async def has_for_rule(self, alert_rule_id: UUID) -> bool:
        return bool(await self.list_by_rule(alert_rule_id))

    @abstractmethod
    async def save(self, alert_notification: AlertNotification) -> None: ...

    @abstractmethod
    async def list_by_rule(self, alert_rule_id: UUID) -> list[AlertNotification]: ...

    @abstractmethod
    async def list_by_workspace(
        self, workspace_id: UUID, *, limit: int = 50, offset: int = 0
    ) -> list[AlertNotification]: ...

    # Workspace-scoped notification log for GET /alert-notifications — scoped via the
    # owning alert_rule's workspace_id (notifications carry no workspace_id of their own).
    # Paginated (newest first): the ledger grows unbounded as rules fire, so a read must
    # never return the whole history.

    @abstractmethod
    async def last_sent_for_rule(self, alert_rule_id: UUID) -> datetime | None: ...

    @abstractmethod
    async def last_sent_for_destination(
        self, workspace_id: UUID, channel: str, destination: str
    ) -> datetime | None: ...

    @abstractmethod
    async def record_destination_sent(
        self, workspace_id: UUID, channel: str, destination: str, sent_at: datetime
    ) -> None:
        """Persist cooldown independently of mutable/deletable alert rules."""
        ...
