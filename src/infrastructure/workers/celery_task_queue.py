"""Celery implementation of the `TaskQueue` port."""

from __future__ import annotations

import asyncio
from uuid import UUID

from application.ports.task_queue import TaskQueue
from infrastructure.observability.logging import REQUEST_ID_HEADER, request_id_ctx
from infrastructure.workers.celery_app import celery_app


class CeleryTaskQueue(TaskQueue):
    """Enqueues delivery tasks on the Celery broker.

    `send_task` by name instead of `.delay()` on the task object: it avoids
    importing the task module (which imports this one — a cycle), and the
    blocking broker publish runs in a worker thread so a slow/down Redis can
    never stall the caller's event loop.

    The current request-id (if any) rides along as a task header so the worker's
    delivery logs correlate with the HTTP request that dispatched the delivery.
    """

    async def enqueue_delivery(self, message_delivery_id: UUID) -> None:
        request_id = request_id_ctx.get()
        # Attach the header only when a request-id is in context. On the HTTP dispatch
        # path the RequestIdMiddleware sets it; on the Beat re-scan path the worker's
        # task_prerun has already bound one (minted for the scan task, propagated here
        # through asyncio.run's context copy), so retried deliveries stay correlated too.
        # The None branch trips only when enqueue runs with no request-id at all.
        headers = {REQUEST_ID_HEADER: request_id} if request_id else None
        await asyncio.to_thread(
            self._send,
            "hookforge.process_delivery",
            [str(message_delivery_id)],
            headers,
        )

    def _send(self, name: str, args: list[str], headers: dict[str, str] | None) -> None:
        celery_app.send_task(name, args=args, headers=headers)
