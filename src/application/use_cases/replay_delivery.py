"""ReplayDelivery — re-send a failed delivery by cloning, not mutating.

A naive "deliver this message to this endpoint again" would violate the
message_deliveries UK (webhook_message_id, endpoint_id) and corrupt the append-only
history. Instead we clone the WebhookMessage (new id, same event_type + payload,
idempotency_key = NULL so it doesn't collide on the idempotency UK) and create ONE
fresh delivery to the same endpoint. replay_jobs links original -> new so the lineage
is explicit. Replay targets one (message, endpoint) pair — it does not re-fan-out.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

from application.dtos.replay_dtos import ReplayResult
from application.ports.task_queue import TaskQueue
from domain.entities.message_delivery import DeliveryStatus, MessageDelivery
from domain.entities.replay_job import ReplayJob
from domain.entities.webhook_message import WebhookMessage
from domain.exceptions.domain_exceptions import (
    DeliveryNotReplayableError,
    MessageDeliveryNotFoundError,
)
from domain.repositories.message_delivery_repository import MessageDeliveryRepository
from domain.repositories.replay_job_repository import ReplayJobRepository
from domain.repositories.webhook_message_repository import WebhookMessageRepository

_REPLAYABLE_STATUSES = frozenset({DeliveryStatus.FAILED, DeliveryStatus.DEAD_LETTER})

# Same rescue seed as DispatchEvent: the enqueue races the request-boundary commit, so
# seed next_retry_at to put the new row under ScanPendingRetries if its task is lost.
_FIRST_ATTEMPT_RESCUE_SECONDS = 60


class ReplayDelivery:
    def __init__(
        self,
        deliveries: MessageDeliveryRepository,
        messages: WebhookMessageRepository,
        replays: ReplayJobRepository,
        task_queue: TaskQueue,
    ) -> None:
        self._deliveries = deliveries
        self._messages = messages
        self._replays = replays
        self._task_queue = task_queue

    async def replay(
        self, workspace_id: UUID, actor_user_id: UUID, delivery_id: UUID
    ) -> ReplayResult:
        original = await self._deliveries.get_by_id(delivery_id)
        if original is None:
            raise MessageDeliveryNotFoundError(f"Delivery {delivery_id} not found")

        # Deliveries carry no workspace_id — they are scoped via their webhook_message.
        # Load it and enforce ownership; "not yours" reads as "not found" (404).
        message = await self._messages.get_by_id(original.webhook_message_id)
        if message is None or message.workspace_id != workspace_id:
            raise MessageDeliveryNotFoundError(f"Delivery {delivery_id} not found")

        if original.status not in _REPLAYABLE_STATUSES:
            raise DeliveryNotReplayableError(
                f"Delivery {delivery_id} is {original.status.value}; "
                "only failed or dead_letter deliveries can be replayed"
            )

        # Clone the message: new id, same content, idempotency_key cleared so it does
        # not collide with the original on the (workspace_id, idempotency_key) UK.
        clone = WebhookMessage(
            workspace_id=message.workspace_id,
            event_type=message.event_type,
            payload=message.payload,
            idempotency_key=None,
        )
        await self._messages.save(clone)

        rescue_at = datetime.now(UTC) + timedelta(seconds=_FIRST_ATTEMPT_RESCUE_SECONDS)
        new_delivery = MessageDelivery(
            webhook_message_id=clone.id,
            endpoint_id=original.endpoint_id,
            next_retry_at=datetime.now(UTC),
            claimed_until=rescue_at,
        )
        await self._deliveries.save(new_delivery)
        await self._task_queue.enqueue_delivery(new_delivery.id)

        job = ReplayJob(
            workspace_id=workspace_id,
            actor_user_id=actor_user_id,
            original_delivery_id=original.id,
            new_delivery_id=new_delivery.id,
        )
        await self._replays.save(job)

        return ReplayResult(new_delivery_id=new_delivery.id, replay_job_id=job.id)
