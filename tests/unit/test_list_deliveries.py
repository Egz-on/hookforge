"""Unit tests for ListDeliveries: list mapping/filters + detail/attempts ownership."""

from __future__ import annotations

from uuid import uuid4

import pytest

from application.dtos.dispatch_dtos import DeliveryAttemptView, DeliveryView
from domain.entities.delivery_attempt import DeliveryAttempt
from domain.entities.endpoint import EventType
from domain.entities.message_delivery import DeliveryStatus, MessageDelivery
from domain.entities.webhook_message import WebhookMessage
from domain.exceptions.domain_exceptions import MessageDeliveryNotFoundError


async def _seed_owned(message_repo, delivery_repo, workspace_id) -> MessageDelivery:
    """Seed a delivery whose webhook_message belongs to `workspace_id`."""
    message = WebhookMessage(
        workspace_id=workspace_id, event_type=EventType("order.created"), payload={}
    )
    await message_repo.save(message)
    delivery = MessageDelivery(webhook_message_id=message.id, endpoint_id=uuid4())
    await delivery_repo.save(delivery)
    return delivery


class TestList:
    async def test_maps_delivery_to_view(self, list_deliveries, delivery_repo) -> None:
        delivery = MessageDelivery(
            webhook_message_id=uuid4(),
            endpoint_id=uuid4(),
            status=DeliveryStatus.SUCCESS,
            attempt_count=1,
            last_http_status=200,
            last_latency_ms=42,
        )
        await delivery_repo.save(delivery)

        views = await list_deliveries.list(uuid4())

        assert len(views) == 1
        view = views[0]
        assert isinstance(view, DeliveryView)
        assert view.id == delivery.id
        assert view.status == "success"  # string value, not the enum
        assert view.last_http_status == 200
        assert view.last_latency_ms == 42

    async def test_filters_by_endpoint(self, list_deliveries, delivery_repo) -> None:
        ep = uuid4()
        await delivery_repo.save(
            MessageDelivery(webhook_message_id=uuid4(), endpoint_id=ep)
        )
        await delivery_repo.save(
            MessageDelivery(webhook_message_id=uuid4(), endpoint_id=uuid4())
        )
        views = await list_deliveries.list(uuid4(), endpoint_id=ep)
        assert len(views) == 1
        assert views[0].endpoint_id == ep

    async def test_filters_by_status(self, list_deliveries, delivery_repo) -> None:
        await delivery_repo.save(
            MessageDelivery(
                webhook_message_id=uuid4(),
                endpoint_id=uuid4(),
                status=DeliveryStatus.FAILED,
            )
        )
        await delivery_repo.save(
            MessageDelivery(
                webhook_message_id=uuid4(),
                endpoint_id=uuid4(),
                status=DeliveryStatus.SUCCESS,
            )
        )
        views = await list_deliveries.list(uuid4(), status=DeliveryStatus.FAILED)
        assert len(views) == 1
        assert views[0].status == "failed"


class TestGet:
    async def test_returns_owned_delivery(
        self, list_deliveries, message_repo, delivery_repo
    ) -> None:
        workspace_id = uuid4()
        delivery = await _seed_owned(message_repo, delivery_repo, workspace_id)

        view = await list_deliveries.get(workspace_id, delivery.id)

        assert isinstance(view, DeliveryView)
        assert view.id == delivery.id

    async def test_foreign_workspace_is_not_found(
        self, list_deliveries, message_repo, delivery_repo
    ) -> None:
        delivery = await _seed_owned(message_repo, delivery_repo, uuid4())
        with pytest.raises(MessageDeliveryNotFoundError):
            await list_deliveries.get(uuid4(), delivery.id)  # different workspace

    async def test_missing_delivery_is_not_found(self, list_deliveries) -> None:
        with pytest.raises(MessageDeliveryNotFoundError):
            await list_deliveries.get(uuid4(), uuid4())


class TestAttempts:
    async def test_returns_attempts_for_owned_delivery(
        self, list_deliveries, message_repo, delivery_repo, attempt_repo
    ) -> None:
        workspace_id = uuid4()
        delivery = await _seed_owned(message_repo, delivery_repo, workspace_id)
        for n in (1, 2):
            await attempt_repo.save(
                DeliveryAttempt(
                    message_delivery_id=delivery.id,
                    attempt_number=n,
                    status=DeliveryStatus.FAILED,
                    http_status_code=500,
                    latency_ms=n * 10,
                )
            )

        views = await list_deliveries.attempts(workspace_id, delivery.id)

        assert [v.attempt_number for v in views] == [1, 2]
        assert all(isinstance(v, DeliveryAttemptView) for v in views)

    async def test_foreign_workspace_is_not_found(
        self, list_deliveries, message_repo, delivery_repo
    ) -> None:
        delivery = await _seed_owned(message_repo, delivery_repo, uuid4())
        with pytest.raises(MessageDeliveryNotFoundError):
            await list_deliveries.attempts(uuid4(), delivery.id)
