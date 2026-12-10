"""Unit tests for ReplayDelivery: clone-not-mutate, enqueue, audit, and guards."""

from __future__ import annotations

from uuid import uuid4

import pytest

from application.dtos.replay_dtos import ReplayResult
from domain.entities.endpoint import EventType
from domain.entities.message_delivery import DeliveryStatus, MessageDelivery
from domain.entities.webhook_message import WebhookMessage
from domain.exceptions.domain_exceptions import (
    DeliveryNotReplayableError,
    MessageDeliveryNotFoundError,
)


async def _seed_delivery(
    message_repo,
    delivery_repo,
    *,
    workspace_id,
    status: DeliveryStatus = DeliveryStatus.FAILED,
) -> MessageDelivery:
    message = WebhookMessage(
        workspace_id=workspace_id,
        event_type=EventType("user.created"),
        payload={"hello": "world"},
        idempotency_key="orig-key",
    )
    await message_repo.save(message)
    delivery = MessageDelivery(
        webhook_message_id=message.id, endpoint_id=uuid4(), status=status
    )
    await delivery_repo.save(delivery)
    return delivery


class TestReplay:
    async def test_clones_message_and_creates_one_pending_delivery(
        self, replay_delivery, message_repo, delivery_repo, replay_job_repo, task_queue
    ) -> None:
        ws, actor = uuid4(), uuid4()
        original = await _seed_delivery(
            message_repo, delivery_repo, workspace_id=ws, status=DeliveryStatus.FAILED
        )

        result = await replay_delivery.replay(ws, actor, original.id)

        assert isinstance(result, ReplayResult)
        # A fresh delivery, pending, to the SAME endpoint, with a NEW id.
        new_delivery = await delivery_repo.get_by_id(result.new_delivery_id)
        assert new_delivery is not None
        assert new_delivery.id != original.id
        assert new_delivery.endpoint_id == original.endpoint_id
        assert new_delivery.status == DeliveryStatus.PENDING
        # A cloned message: new id, same content, idempotency_key cleared.
        clone = await message_repo.get_by_id(new_delivery.webhook_message_id)
        assert clone is not None
        assert clone.id != original.webhook_message_id
        assert clone.payload == {"hello": "world"}
        assert clone.event_type.value == "user.created"
        assert clone.idempotency_key is None
        # Enqueued + audited.
        assert task_queue.enqueued == [new_delivery.id]
        job = await replay_job_repo.get_by_id(result.replay_job_id)
        assert job is not None
        assert job.original_delivery_id == original.id
        assert job.new_delivery_id == new_delivery.id
        assert job.actor_user_id == actor

    async def test_leaves_the_original_delivery_untouched(
        self, replay_delivery, message_repo, delivery_repo
    ) -> None:
        ws = uuid4()
        original = await _seed_delivery(
            message_repo, delivery_repo, workspace_id=ws, status=DeliveryStatus.FAILED
        )
        await replay_delivery.replay(ws, uuid4(), original.id)
        reloaded = await delivery_repo.get_by_id(original.id)
        assert reloaded is not None
        assert reloaded.status == DeliveryStatus.FAILED

    async def test_dead_letter_is_replayable(
        self, replay_delivery, message_repo, delivery_repo
    ) -> None:
        ws = uuid4()
        original = await _seed_delivery(
            message_repo,
            delivery_repo,
            workspace_id=ws,
            status=DeliveryStatus.DEAD_LETTER,
        )
        result = await replay_delivery.replay(ws, uuid4(), original.id)
        assert result.new_delivery_id is not None

    @pytest.mark.parametrize("status", [DeliveryStatus.PENDING, DeliveryStatus.SUCCESS])
    async def test_non_terminal_delivery_is_not_replayable(
        self, replay_delivery, message_repo, delivery_repo, status
    ) -> None:
        ws = uuid4()
        original = await _seed_delivery(
            message_repo, delivery_repo, workspace_id=ws, status=status
        )
        with pytest.raises(DeliveryNotReplayableError):
            await replay_delivery.replay(ws, uuid4(), original.id)

    async def test_missing_delivery_is_not_found(self, replay_delivery) -> None:
        with pytest.raises(MessageDeliveryNotFoundError):
            await replay_delivery.replay(uuid4(), uuid4(), uuid4())

    async def test_foreign_workspace_is_not_found(
        self, replay_delivery, message_repo, delivery_repo
    ) -> None:
        original = await _seed_delivery(
            message_repo, delivery_repo, workspace_id=uuid4()
        )
        with pytest.raises(MessageDeliveryNotFoundError):
            await replay_delivery.replay(uuid4(), uuid4(), original.id)
