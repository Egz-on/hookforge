from __future__ import annotations
from abc import ABC, abstractmethod
from uuid import UUID

from domain.entities.endpoint import Endpoint, EventType


class EndpointRepository(ABC):
    @abstractmethod
    async def save(self, endpoint: Endpoint) -> None: ...

    @abstractmethod
    async def get_by_id(self, endpoint_id: UUID) -> Endpoint | None: ...

    @abstractmethod
    async def get_by_workspace_id(self, workspace_id: UUID) -> list[Endpoint]: ...

    async def count_by_workspace(self, workspace_id: UUID) -> int:
        return len(await self.get_by_workspace_id(workspace_id))

    # workspace_id keeps the fan-out tenant-scoped: without it, workspace A's event
    # would be delivered to every workspace subscribed to that event type.
    @abstractmethod
    async def get_active_by_event_type(
        self, workspace_id: UUID, event_type: EventType
    ) -> list[Endpoint]: ...

    @abstractmethod
    async def delete(self, endpoint_id: UUID) -> None: ...

    # Circuit-breaker counters, updated by the delivery worker. These are targeted,
    # atomic column writes — NOT a full-aggregate save — so a delivery in flight
    # never clobbers a concurrent user edit (a manual deactivate, a subscription
    # change) and concurrent failures never lose an increment.
    @abstractmethod
    async def record_delivery_failure(
        self, endpoint_id: UUID, max_failure_count: int
    ) -> None: ...

    # Atomic: failure_count += 1, and deactivate iff the new count hits the max
    # (only ever active -> inactive; never re-activates a user-disabled endpoint).

    @abstractmethod
    async def reset_failure_count(self, endpoint_id: UUID) -> None: ...

    # A successful delivery clears the counter.

    # Global (cross-workspace) count of active endpoints — an operator-facing ops
    # aggregate that feeds the `active_endpoints_count` metric. Deliberately NOT
    # workspace-scoped: the gauge carries no workspace label (faza6 §K), so a single
    # number for the whole deployment is what the observability layer needs.
    @abstractmethod
    async def count_active(self) -> int: ...
