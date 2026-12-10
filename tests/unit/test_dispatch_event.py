"""Unit tests for the DispatchEvent use case (fake repos/queue — no DB, no broker)."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

import pytest

from application.dtos.dispatch_dtos import DispatchEventInput
from domain.entities.endpoint import Endpoint, EndpointURL, EventType
from domain.entities.message_delivery import DeliveryStatus
from domain.exceptions.domain_exceptions import (
    InvalidEventPayloadError,
    InvalidEventTypeError,
)

WORKSPACE_ID = uuid4()
EVENT = "order.created"


def _endpoint(
    *, workspace_id=WORKSPACE_ID, event_types=(EVENT,), is_active=True
) -> Endpoint:
    endpoint = Endpoint(
        workspace_id=workspace_id,
        url=EndpointURL("https://receiver.example.com/hooks"),
        secret="whsec_x",
        event_types=[EventType(e) for e in event_types],
    )
    endpoint.is_active = is_active
    return endpoint


def _input(**kw: object) -> DispatchEventInput:
    defaults: dict = {
        "workspace_id": WORKSPACE_ID,
        "event_type": EVENT,
        "payload": {"order_id": 42},
        "idempotency_key": None,
    }
    defaults.update(kw)
    return DispatchEventInput(**defaults)


class TestFanOut:
    async def test_creates_one_pending_delivery_and_task_per_subscribed_endpoint(
        self, dispatch_event, endpoint_repo, delivery_repo, task_queue
    ) -> None:
        subscribed = [_endpoint(), _endpoint(), _endpoint()]
        for e in subscribed:
            await endpoint_repo.save(e)

        result = await dispatch_event.dispatch(_input())

        assert len(result.delivery_ids) == 3
        assert result.duplicate is False
        assert sorted(task_queue.enqueued) == sorted(result.delivery_ids)
        deliveries = list(delivery_repo.saved.values())
        assert {d.endpoint_id for d in deliveries} == {e.id for e in subscribed}
        assert all(d.status == DeliveryStatus.PENDING for d in deliveries)
        assert all(d.attempt_count == 0 for d in deliveries)
        # Rescue seed: a lost broker task must leave the row visible to
        # ScanPendingRetries, so next_retry_at is never NULL at creation.
        assert all(d.next_retry_at is not None for d in deliveries)

    async def test_skips_unsubscribed_inactive_and_other_workspace_endpoints(
        self, dispatch_event, endpoint_repo, task_queue
    ) -> None:
        target = _endpoint()
        await endpoint_repo.save(target)
        await endpoint_repo.save(_endpoint(event_types=("invoice.paid",)))
        await endpoint_repo.save(_endpoint(is_active=False))
        await endpoint_repo.save(_endpoint(workspace_id=uuid4()))  # tenant isolation

        result = await dispatch_event.dispatch(_input())

        assert len(result.delivery_ids) == 1
        assert len(task_queue.enqueued) == 1

    async def test_saves_message_even_when_no_endpoint_matches(
        self, dispatch_event, message_repo, task_queue
    ) -> None:
        result = await dispatch_event.dispatch(_input())

        assert result.delivery_ids == []
        assert task_queue.enqueued == []
        saved = message_repo.saved[result.message_id]
        assert saved.payload == {"order_id": 42}
        assert saved.workspace_id == WORKSPACE_ID

    async def test_invalid_event_type_raises_and_saves_nothing(
        self, dispatch_event, message_repo
    ) -> None:
        with pytest.raises(InvalidEventTypeError):
            await dispatch_event.dispatch(_input(event_type="not-dotted"))
        assert message_repo.saved == {}

    async def test_non_json_payload_is_rejected_at_the_edge(
        self, dispatch_event, message_repo
    ) -> None:
        # A poison payload must 422 at dispatch, not crash every worker attempt.
        with pytest.raises(InvalidEventPayloadError):
            await dispatch_event.dispatch(_input(payload={"when": datetime.now(UTC)}))
        assert message_repo.saved == {}


class TestIdempotency:
    async def test_hit_returns_existing_message_without_redispatch(
        self, dispatch_event, endpoint_repo, message_repo, delivery_repo, task_queue
    ) -> None:
        await endpoint_repo.save(_endpoint())
        first = await dispatch_event.dispatch(_input(idempotency_key="key-1"))

        second = await dispatch_event.dispatch(_input(idempotency_key="key-1"))

        assert second.duplicate is True
        assert second.message_id == first.message_id
        assert sorted(second.delivery_ids) == sorted(first.delivery_ids)
        assert len(message_repo.saved) == 1  # no second message
        assert len(delivery_repo.saved) == 1  # no new deliveries
        assert len(task_queue.enqueued) == 1  # no new tasks

    async def test_same_key_in_another_workspace_is_not_a_hit(
        self, dispatch_event, message_repo
    ) -> None:
        await dispatch_event.dispatch(_input(idempotency_key="key-1"))
        other = await dispatch_event.dispatch(
            _input(workspace_id=uuid4(), idempotency_key="key-1")
        )

        assert other.duplicate is False
        assert len(message_repo.saved) == 2

    async def test_no_key_always_dispatches(self, dispatch_event, message_repo) -> None:
        await dispatch_event.dispatch(_input())
        await dispatch_event.dispatch(_input())
        assert len(message_repo.saved) == 2

    async def test_uk_race_loser_returns_the_winners_message(
        self, dispatch_event, endpoint_repo, message_repo, delivery_repo
    ) -> None:
        # Layer 2: two parallel requests race past the app check; the DB unique
        # key rejects the loser's save and it must answer with the winner.
        await endpoint_repo.save(_endpoint())
        first = await dispatch_event.dispatch(_input(idempotency_key="key-1"))

        # Simulate the loser's app check running before the winner's commit was
        # visible: the first lookup misses, then the UK on save fires.
        real_lookup = message_repo.get_by_idempotency_key
        calls = {"n": 0}

        async def racy_lookup(workspace_id, idempotency_key):
            calls["n"] += 1
            if calls["n"] == 1:
                return None  # app check misses — the winner isn't visible "yet"
            return await real_lookup(workspace_id, idempotency_key)

        message_repo.get_by_idempotency_key = racy_lookup

        second = await dispatch_event.dispatch(_input(idempotency_key="key-1"))

        assert second.duplicate is True
        assert second.message_id == first.message_id
        assert len(message_repo.saved) == 1  # the loser's message was never stored
        assert len(delivery_repo.saved) == len(first.delivery_ids)  # no re-fan-out
