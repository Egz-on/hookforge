"""Port for enqueueing background delivery work.

The application decides WHAT gets enqueued; the broker (Celery in infrastructure)
decides HOW. Keeping enqueueing behind this port keeps the use cases framework-free
and lets unit tests assert on enqueued ids with a fake.

The method is async: enqueueing is a network call to the broker, and the callers
run on the API event loop — Celery's sync `.delay()` must be wrapped (e.g.
``asyncio.to_thread``) by the adapter so a slow/down broker cannot stall the loop.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from uuid import UUID


class TaskQueue(ABC):
    @abstractmethod
    async def enqueue_delivery(self, message_delivery_id: UUID) -> None: ...
