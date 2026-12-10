"""Port for streaming delivery outcomes to live subscribers.

The worker emits one `DeliveryStatusEvent` per delivery attempt; the adapter
(Redis pub/sub in infrastructure) fans it out per workspace to the API sockets.
Keeping this behind a port keeps `application/` free of Redis/Starlette, exactly
like `WebhookSender` and `TaskQueue`.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from uuid import UUID

from application.dtos.analytics_dtos import DeliveryStatusEvent


class DeliveryEventPublisher(ABC):
    @abstractmethod
    async def publish(self, workspace_id: UUID, event: DeliveryStatusEvent) -> None: ...

    # Best-effort / at-most-once: NEVER raises. The live stream is a convenience
    # tail — the DB stays the source of truth — so a Redis outage must degrade the
    # stream, never fail or slow a delivery. Adapters swallow transport errors.
