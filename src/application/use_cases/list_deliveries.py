"""Delivery read use cases — list, detail, and the attempt log (GET /deliveries...).

The GET /deliveries listing deferred at the end of Phase 3 lands here, plus the
single-delivery detail and its attempt log. Deliveries carry no workspace_id of
their own — they are scoped via their webhook_message — so detail/attempts load the
message and enforce ownership ("not yours" reads as "not found", anti-enumeration).
Filtering/pagination happen in the repository; this use case maps to the DTOs.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from application.dtos.dispatch_dtos import DeliveryAttemptView, DeliveryView
from domain.entities.delivery_attempt import DeliveryAttempt
from domain.entities.message_delivery import DeliveryStatus, MessageDelivery
from domain.exceptions.domain_exceptions import MessageDeliveryNotFoundError
from domain.repositories.delivery_attempt_repository import DeliveryAttemptRepository
from domain.repositories.message_delivery_repository import MessageDeliveryRepository
from domain.repositories.webhook_message_repository import WebhookMessageRepository


def _to_view(delivery: MessageDelivery) -> DeliveryView:
    return DeliveryView(
        id=delivery.id,
        webhook_message_id=delivery.webhook_message_id,
        endpoint_id=delivery.endpoint_id,
        status=delivery.status.value,
        attempt_count=delivery.attempt_count,
        next_retry_at=delivery.next_retry_at,
        completed_at=delivery.completed_at,
        last_http_status=delivery.last_http_status,
        last_latency_ms=delivery.last_latency_ms,
    )


def _to_attempt_view(attempt: DeliveryAttempt) -> DeliveryAttemptView:
    return DeliveryAttemptView(
        id=attempt.id,
        message_delivery_id=attempt.message_delivery_id,
        attempt_number=attempt.attempt_number,
        status=attempt.status.value,
        http_status_code=attempt.http_status_code,
        response_body=attempt.response_body,
        latency_ms=attempt.latency_ms,
        attempted_at=attempt.attempted_at,
    )


class ListDeliveries:
    def __init__(
        self,
        deliveries: MessageDeliveryRepository,
        messages: WebhookMessageRepository,
        attempts: DeliveryAttemptRepository,
    ) -> None:
        self._deliveries = deliveries
        self._messages = messages
        self._attempts = attempts

    async def get(self, workspace_id: UUID, delivery_id: UUID) -> DeliveryView:
        delivery = await self._get_owned(workspace_id, delivery_id)
        return _to_view(delivery)

    async def attempts(
        self, workspace_id: UUID, delivery_id: UUID
    ) -> list[DeliveryAttemptView]:
        await self._get_owned(workspace_id, delivery_id)  # ownership guard
        attempts = await self._attempts.get_by_message_delivery_id(delivery_id)
        return [_to_attempt_view(a) for a in attempts]

    # Defined after the other `list[...]`-returning methods on purpose: `list` shadows
    # the builtin inside the class body, so any later `list[...]` annotation would
    # resolve to this method (mypy error).
    async def list(
        self,
        workspace_id: UUID,
        *,
        endpoint_id: UUID | None = None,
        status: DeliveryStatus | None = None,
        since: datetime | None = None,
        until: datetime | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[DeliveryView]:
        deliveries = await self._deliveries.list_filtered(
            workspace_id,
            endpoint_id=endpoint_id,
            status=status,
            since=since,
            until=until,
            limit=limit,
            offset=offset,
        )
        return [_to_view(d) for d in deliveries]

    async def _get_owned(
        self, workspace_id: UUID, delivery_id: UUID
    ) -> MessageDelivery:
        delivery = await self._deliveries.get_by_id(delivery_id)
        if delivery is None:
            raise MessageDeliveryNotFoundError(f"Delivery {delivery_id} not found")
        message = await self._messages.get_by_id(delivery.webhook_message_id)
        if message is None or message.workspace_id != workspace_id:
            raise MessageDeliveryNotFoundError(f"Delivery {delivery_id} not found")
        return delivery
