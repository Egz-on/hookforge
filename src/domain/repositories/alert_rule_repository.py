from __future__ import annotations
from abc import ABC, abstractmethod
from uuid import UUID

from domain.entities.alert_rule import AlertRule


class AlertRuleRepository(ABC):
    @abstractmethod
    async def save(self, alert_rule: AlertRule) -> None: ...

    @abstractmethod
    async def get_by_id(self, alert_rule_id: UUID) -> AlertRule | None: ...

    @abstractmethod
    async def get_by_workspace_id(self, workspace_id: UUID) -> list[AlertRule]: ...

    async def count_by_workspace(self, workspace_id: UUID) -> int:
        return len(await self.get_by_workspace_id(workspace_id))

    @abstractmethod
    async def get_all_active(self) -> list[AlertRule]: ...

    # Cross-workspace fetch for the EvaluateAlertRules Beat job, which sweeps every
    # active rule on a tick. The evaluation stays workspace-scoped downstream: each
    # rule's failure count is queried by its own workspace_id (+ endpoint_id).

    @abstractmethod
    async def get_active_for_endpoint(
        self, workspace_id: UUID, endpoint_id: UUID
    ) -> list[AlertRule]: ...

    @abstractmethod
    async def delete(self, alert_rule_id: UUID) -> None: ...
