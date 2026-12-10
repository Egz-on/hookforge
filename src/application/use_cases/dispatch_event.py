"""DispatchEvent use case — the entry point of the webhook engine.

Orchestrates: payload validation → idempotency check → save WebhookMessage →
find the workspace's active endpoints for the event type → create one pending
MessageDelivery per endpoint → enqueue one task per delivery. Signing and the
HTTP POST happen later, in the worker (ProcessDelivery) — dispatch only records
intent and fans out.

Idempotency is two-layered: the app check here covers the normal case, and the
DB unique key (workspace_id, idempotency_key) is the backstop for two parallel
requests racing past the check — the repository translates that IntegrityError
into DuplicateIdempotencyKeyError, which this use case turns into the same
"return the winner" response as an app-check hit.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from application.dtos.dispatch_dtos import DispatchEventInput, DispatchEventOutput
from application.ports.task_queue import TaskQueue
from domain.entities.endpoint import EventType
from domain.entities.message_delivery import MessageDelivery
from domain.entities.webhook_message import WebhookMessage
from domain.common.constants import WorkspaceLimits
from domain.exceptions.domain_exceptions import (
    DuplicateIdempotencyKeyError,
    InvalidEventPayloadError,
    WorkspaceQuotaExceededError,
)
from domain.repositories.endpoint_repository import EndpointRepository
from domain.repositories.message_delivery_repository import MessageDeliveryRepository
from domain.repositories.webhook_message_repository import WebhookMessageRepository

# A dispatch-created delivery must be rescuable if its broker task is lost (the
# enqueue below races the request-boundary commit; a rollback leaves ghost tasks;
# Redis can be flushed). Seeding next_retry_at puts the row under the existing
# ScanPendingRetries query once this grace expires. A normally-processed delivery
# is saved with a new state long before that, so the common path never double-fires.
_FIRST_ATTEMPT_RESCUE_SECONDS = 60


def _ensure_json_payload(payload: dict[str, Any]) -> None:
    """Reject payloads that cannot round-trip through JSONB at the API edge (422)
    instead of letting the worker crash later.

    `allow_nan=False` matters: json.dumps accepts NaN/Infinity by default, but
    Postgres JSONB rejects them — without this they would pass here and blow up
    with an untranslated DBAPIError at insert time.
    """
    try:
        json.dumps(payload, allow_nan=False)
    except (TypeError, ValueError) as exc:
        raise InvalidEventPayloadError(
            f"Payload is not JSON-serializable: {exc}"
        ) from exc


class DispatchEvent:
    def __init__(
        self,
        messages: WebhookMessageRepository,
        endpoints: EndpointRepository,
        deliveries: MessageDeliveryRepository,
        task_queue: TaskQueue,
    ) -> None:
        self._messages = messages
        self._endpoints = endpoints
        self._deliveries = deliveries
        self._task_queue = task_queue

    async def dispatch(self, data: DispatchEventInput) -> DispatchEventOutput:
        event_type = EventType(data.event_type)  # raises InvalidEventTypeError (422)
        _ensure_json_payload(data.payload)  # raises InvalidEventPayloadError (422)

        # Idempotency, layer 1: the app check.
        if data.idempotency_key is not None:
            existing = await self._messages.get_by_idempotency_key(
                data.workspace_id, data.idempotency_key
            )
            if existing is not None:
                return await self._duplicate_output(existing.id)

        message = WebhookMessage(
            workspace_id=data.workspace_id,
            event_type=event_type,
            payload=data.payload,
            idempotency_key=data.idempotency_key,
        )
        try:
            await self._messages.save(message)
        except DuplicateIdempotencyKeyError:
            # Idempotency, layer 2: the DB unique key caught a race the app check
            # missed — a parallel request saved the same key in between. Answer
            # with the winner's message, exactly like an app-check hit.
            if data.idempotency_key is None:  # UK only exists for keyed messages
                raise
            existing = await self._messages.get_by_idempotency_key(
                data.workspace_id, data.idempotency_key
            )
            if existing is None:  # the winner must be visible; if not, re-raise
                raise
            return await self._duplicate_output(existing.id)

        # Fan-out: one pending delivery + one task per subscribed active endpoint.
        # The query is workspace-scoped — events never cross tenants.
        targets = await self._endpoints.get_active_by_event_type(
            data.workspace_id, event_type
        )
        # Also bound legacy workspaces created before endpoint quotas existed.
        if len(targets) > WorkspaceLimits.ENDPOINTS:
            raise WorkspaceQuotaExceededError(
                "matching endpoints per event", WorkspaceLimits.ENDPOINTS
            )
        rescue_at = datetime.now(UTC) + timedelta(seconds=_FIRST_ATTEMPT_RESCUE_SECONDS)
        delivery_ids: list[UUID] = []
        for endpoint in targets:
            delivery = MessageDelivery(
                webhook_message_id=message.id,
                endpoint_id=endpoint.id,
                next_retry_at=datetime.now(UTC),
                claimed_until=rescue_at,
            )
            await self._deliveries.save(delivery)
            # NOTE (C-layer wiring): this reaches the broker before the request
            # transaction commits. A premature dequeue dies on
            # MessageDeliveryNotFoundError and the rescue seed re-enqueues the row
            # after commit; the durable fix is enqueue-on-commit or an outbox.
            await self._task_queue.enqueue_delivery(delivery.id)
            delivery_ids.append(delivery.id)

        return DispatchEventOutput(message_id=message.id, delivery_ids=delivery_ids)

    async def _duplicate_output(self, message_id: UUID) -> DispatchEventOutput:
        existing_deliveries = await self._deliveries.get_by_message_id(message_id)
        return DispatchEventOutput(
            message_id=message_id,
            delivery_ids=[d.id for d in existing_deliveries],
            duplicate=True,
        )
