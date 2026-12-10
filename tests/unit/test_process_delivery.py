"""Unit tests for ProcessDelivery and ScanPendingRetries (fake sender/repos)."""

from __future__ import annotations

import hashlib
import hmac
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from application.ports.webhook_sender import SendResult
from domain.entities.endpoint import Endpoint, EndpointURL, EventType
from domain.entities.message_delivery import (
    RETRY_DELAYS_SECONDS,
    DeliveryStatus,
    MessageDelivery,
)
from domain.entities.webhook_message import WebhookMessage
from domain.exceptions.domain_exceptions import MessageDeliveryNotFoundError

WORKSPACE_ID = uuid4()
SECRET = "whsec_x"

_FAILED = SendResult(status_code=500, latency_ms=30, body_snippet="boom")


async def _seed_delivery(
    endpoint_repo,
    message_repo,
    delivery_repo,
    *,
    attempt_count: int = 0,
    endpoint_active: bool = True,
    endpoint_failure_count: int = 0,
) -> MessageDelivery:
    endpoint = Endpoint(
        workspace_id=WORKSPACE_ID,
        url=EndpointURL("https://receiver.example.com/hooks"),
        secret=SECRET,
        event_types=[EventType("order.created")],
    )
    endpoint.is_active = endpoint_active
    endpoint.failure_count = endpoint_failure_count
    message = WebhookMessage(
        workspace_id=WORKSPACE_ID,
        event_type=EventType("order.created"),
        payload={"order_id": 42},
    )
    delivery = MessageDelivery(
        webhook_message_id=message.id,
        endpoint_id=endpoint.id,
        attempt_count=attempt_count,
    )
    await endpoint_repo.save(endpoint)
    await message_repo.save(message)
    await delivery_repo.save(delivery)
    return delivery


class TestProcessDelivery:
    @pytest.mark.security
    async def test_duplicate_after_failure_cannot_burn_backoff(
        self,
        process_delivery,
        endpoint_repo,
        message_repo,
        delivery_repo,
        attempt_repo,
        webhook_sender,
    ) -> None:
        webhook_sender.results = [_FAILED]
        delivery = await _seed_delivery(endpoint_repo, message_repo, delivery_repo)
        await process_delivery.process(delivery.id)
        before = await delivery_repo.get_by_id(delivery.id)
        endpoint_before = await endpoint_repo.get_by_id(delivery.endpoint_id)

        assert await process_delivery.process(delivery.id) is None
        after = await delivery_repo.get_by_id(delivery.id)
        endpoint_after = await endpoint_repo.get_by_id(delivery.endpoint_id)
        assert after.attempt_count == before.attempt_count == 1
        assert after.next_retry_at == before.next_retry_at
        assert after.status == DeliveryStatus.PENDING
        assert len(attempt_repo.saved) == 1
        assert endpoint_after.failure_count == endpoint_before.failure_count

    async def test_success_marks_delivery_and_logs_attempt(
        self, process_delivery, endpoint_repo, message_repo, delivery_repo, attempt_repo
    ) -> None:
        delivery = await _seed_delivery(endpoint_repo, message_repo, delivery_repo)

        await process_delivery.process(delivery.id)

        updated = await delivery_repo.get_by_id(delivery.id)
        assert updated.status == DeliveryStatus.SUCCESS
        assert updated.attempt_count == 1
        assert updated.last_http_status == 200
        assert updated.completed_at is not None
        assert updated.next_retry_at is None
        (attempt,) = attempt_repo.saved
        assert attempt.attempt_number == 1
        assert attempt.status == DeliveryStatus.SUCCESS
        assert attempt.http_status_code == 200

    async def test_sends_cryptographically_valid_signature(
        self,
        process_delivery,
        endpoint_repo,
        message_repo,
        delivery_repo,
        webhook_sender,
    ) -> None:
        delivery = await _seed_delivery(endpoint_repo, message_repo, delivery_repo)

        await process_delivery.process(delivery.id)

        (url, body, headers) = webhook_sender.calls[0]
        assert url == "https://receiver.example.com/hooks"
        assert str(delivery.webhook_message_id).encode() in body  # consumer dedup id
        assert b'"event_type":"order.created"' in body
        assert headers["Content-Type"] == "application/json"

        # Verify the signature exactly as a receiver would: recompute the HMAC
        # over f"{t}.{body}" with the shared secret and compare digests.
        header = headers["X-Hookforge-Signature"]
        t_part, v1_part = header.split(",", 1)
        t = int(t_part.removeprefix("t="))
        v1 = v1_part.removeprefix("v1=")
        expected = hmac.new(
            SECRET.encode(), f"{t}.".encode() + body, hashlib.sha256
        ).hexdigest()
        assert hmac.compare_digest(v1, expected)

    async def test_failure_schedules_retry(
        self,
        process_delivery,
        endpoint_repo,
        message_repo,
        delivery_repo,
        attempt_repo,
        webhook_sender,
    ) -> None:
        webhook_sender.results = [_FAILED]
        delivery = await _seed_delivery(endpoint_repo, message_repo, delivery_repo)

        await process_delivery.process(delivery.id)

        # failed -> schedule_retry() puts it back to pending with next_retry_at set
        updated = await delivery_repo.get_by_id(delivery.id)
        assert updated.status == DeliveryStatus.PENDING
        assert updated.next_retry_at is not None
        expected = datetime.now(UTC) + timedelta(seconds=RETRY_DELAYS_SECONDS[0])
        assert abs((updated.next_retry_at - expected).total_seconds()) < 5
        (attempt,) = attempt_repo.saved
        assert attempt.status == DeliveryStatus.FAILED
        assert attempt.http_status_code == 500

    async def test_timeout_counts_as_failure(
        self,
        process_delivery,
        endpoint_repo,
        message_repo,
        delivery_repo,
        webhook_sender,
    ) -> None:
        webhook_sender.results = [
            SendResult(status_code=None, latency_ms=10_000, body_snippet="timeout")
        ]
        delivery = await _seed_delivery(endpoint_repo, message_repo, delivery_repo)

        await process_delivery.process(delivery.id)

        updated = await delivery_repo.get_by_id(delivery.id)
        assert updated.status == DeliveryStatus.PENDING  # retry scheduled
        assert updated.last_http_status is None

    async def test_fifth_failure_goes_to_dead_letter(
        self,
        process_delivery,
        endpoint_repo,
        message_repo,
        delivery_repo,
        webhook_sender,
    ) -> None:
        webhook_sender.results = [
            SendResult(status_code=503, latency_ms=20, body_snippet=None)
        ]
        # 4 tries already burned: this run is attempt 5 of 5 — the last one.
        delivery = await _seed_delivery(
            endpoint_repo, message_repo, delivery_repo, attempt_count=4
        )

        await process_delivery.process(delivery.id)

        updated = await delivery_repo.get_by_id(delivery.id)
        assert updated.attempt_count == 5
        assert updated.status == DeliveryStatus.DEAD_LETTER
        assert updated.next_retry_at is None
        assert updated.completed_at is not None

    async def test_attempt_log_is_append_only_across_retries(
        self,
        process_delivery,
        endpoint_repo,
        message_repo,
        delivery_repo,
        attempt_repo,
        webhook_sender,
        monkeypatch,
    ) -> None:
        webhook_sender.results = [
            _FAILED,
            SendResult(status_code=200, latency_ms=15, body_snippet="ok"),
        ]
        delivery = await _seed_delivery(endpoint_repo, message_repo, delivery_repo)

        await process_delivery.process(delivery.id)
        # Advance the test clock, not the durable retry record. An immediate
        # duplicate must not be allowed to consume the scheduled retry.
        due_at = (await delivery_repo.get_by_id(delivery.id)).next_retry_at

        class DueClock(datetime):
            @classmethod
            def now(cls, tz=None):
                return due_at + timedelta(seconds=1)

        monkeypatch.setattr("application.use_cases.process_delivery.datetime", DueClock)
        await process_delivery.process(delivery.id)

        numbers = [a.attempt_number for a in attempt_repo.saved]
        assert numbers == [1, 2]
        updated = await delivery_repo.get_by_id(delivery.id)
        assert updated.status == DeliveryStatus.SUCCESS

    async def test_duplicate_task_on_terminal_delivery_is_a_noop(
        self,
        process_delivery,
        endpoint_repo,
        message_repo,
        delivery_repo,
        attempt_repo,
        webhook_sender,
    ) -> None:
        # The queue is at-least-once: a duplicate task must never resurrect a
        # terminal state or re-POST an already-delivered message.
        delivery = await _seed_delivery(endpoint_repo, message_repo, delivery_repo)
        await process_delivery.process(delivery.id)  # -> SUCCESS

        await process_delivery.process(delivery.id)  # duplicate task

        updated = await delivery_repo.get_by_id(delivery.id)
        assert updated.status == DeliveryStatus.SUCCESS
        assert updated.attempt_count == 1  # not bumped
        assert len(webhook_sender.calls) == 1  # no second POST
        assert len(attempt_repo.saved) == 1

    async def test_inactive_endpoint_dead_letters_without_post(
        self,
        process_delivery,
        endpoint_repo,
        message_repo,
        delivery_repo,
        attempt_repo,
        webhook_sender,
    ) -> None:
        delivery = await _seed_delivery(
            endpoint_repo, message_repo, delivery_repo, endpoint_active=False
        )

        await process_delivery.process(delivery.id)

        updated = await delivery_repo.get_by_id(delivery.id)
        assert updated.status == DeliveryStatus.DEAD_LETTER
        assert webhook_sender.calls == []  # deactivated receivers get no POST
        assert attempt_repo.saved == []

    async def test_failure_trips_the_endpoint_circuit_breaker(
        self,
        process_delivery,
        endpoint_repo,
        message_repo,
        delivery_repo,
        webhook_sender,
    ) -> None:
        webhook_sender.results = [_FAILED]
        # One failure away from max_failure_count (5): this attempt trips it.
        delivery = await _seed_delivery(
            endpoint_repo, message_repo, delivery_repo, endpoint_failure_count=4
        )

        await process_delivery.process(delivery.id)

        endpoint = await endpoint_repo.get_by_id(delivery.endpoint_id)
        assert endpoint.is_active is False
        assert endpoint.failure_count == 5

    async def test_success_resets_the_endpoint_failure_count(
        self, process_delivery, endpoint_repo, message_repo, delivery_repo
    ) -> None:
        delivery = await _seed_delivery(
            endpoint_repo, message_repo, delivery_repo, endpoint_failure_count=2
        )

        await process_delivery.process(delivery.id)

        endpoint = await endpoint_repo.get_by_id(delivery.endpoint_id)
        assert endpoint.failure_count == 0

    async def test_unknown_delivery_id_raises(self, process_delivery) -> None:
        with pytest.raises(MessageDeliveryNotFoundError):
            await process_delivery.process(uuid4())

    async def test_dangling_message_reference_raises(
        self, process_delivery, endpoint_repo, message_repo, delivery_repo
    ) -> None:
        delivery = await _seed_delivery(endpoint_repo, message_repo, delivery_repo)
        message_repo.saved.clear()  # simulate the message row vanishing

        with pytest.raises(MessageDeliveryNotFoundError):
            await process_delivery.process(delivery.id)


class TestProcessDeliveryPublishesLiveEvents:
    """process() returns the pending live-stream event (workspace_id, event) instead
    of publishing inline — the Celery wrapper publishes it after the commit. The
    event reports THIS attempt's outcome (success / failed / dead_letter), never the
    row's post-retry `pending`."""

    async def test_success_returns_success_event(
        self, process_delivery, endpoint_repo, message_repo, delivery_repo
    ) -> None:
        delivery = await _seed_delivery(endpoint_repo, message_repo, delivery_repo)

        pending = await process_delivery.process(delivery.id)

        assert pending is not None
        workspace_id, event = pending
        assert workspace_id == WORKSPACE_ID
        assert event.delivery_id == delivery.id
        assert event.endpoint_id == delivery.endpoint_id
        assert event.status == "success"
        assert event.latency_ms == 12  # FakeWebhookSender's default success latency
        assert event.error is None

    async def test_retryable_failure_returns_failed_event(
        self,
        process_delivery,
        endpoint_repo,
        message_repo,
        delivery_repo,
        webhook_sender,
    ) -> None:
        webhook_sender.results = [_FAILED]
        delivery = await _seed_delivery(endpoint_repo, message_repo, delivery_repo)

        pending = await process_delivery.process(delivery.id)

        assert pending is not None
        _, event = pending
        # The row goes back to PENDING for the retry, but the stream says "failed".
        assert event.status == "failed"
        assert event.error == "http_500"  # short, safe reason — never the response body

    async def test_final_failure_returns_dead_letter_event(
        self,
        process_delivery,
        endpoint_repo,
        message_repo,
        delivery_repo,
        webhook_sender,
    ) -> None:
        webhook_sender.results = [
            SendResult(status_code=503, latency_ms=20, body_snippet=None)
        ]
        delivery = await _seed_delivery(
            endpoint_repo, message_repo, delivery_repo, attempt_count=4
        )

        pending = await process_delivery.process(delivery.id)

        assert pending is not None
        _, event = pending
        assert event.status == "dead_letter"
        assert event.error == "http_503"  # short status reason

    async def test_timeout_failure_reports_no_response(
        self,
        process_delivery,
        endpoint_repo,
        message_repo,
        delivery_repo,
        webhook_sender,
    ) -> None:
        webhook_sender.results = [
            SendResult(status_code=None, latency_ms=10_000, body_snippet=None)
        ]
        delivery = await _seed_delivery(endpoint_repo, message_repo, delivery_repo)

        pending = await process_delivery.process(delivery.id)

        assert pending is not None
        _, event = pending
        assert event.status == "failed"
        assert event.error == "transport_error"  # transport failure, no status code

    async def test_inactive_endpoint_returns_dead_letter_event(
        self, process_delivery, endpoint_repo, message_repo, delivery_repo
    ) -> None:
        # No POST happens, but a breaker-tripped/disabled-endpoint dead-letter is a
        # terminal failure the dashboard must still see — so process() returns an event
        # (the Celery wrapper publishes it after the commit, like every other outcome).
        delivery = await _seed_delivery(
            endpoint_repo, message_repo, delivery_repo, endpoint_active=False
        )

        pending = await process_delivery.process(delivery.id)

        assert pending is not None
        workspace_id, event = pending
        assert workspace_id == WORKSPACE_ID
        assert event.status == "dead_letter"
        assert event.endpoint_id == delivery.endpoint_id
        assert event.error == "endpoint_inactive"

    async def test_duplicate_task_returns_no_event(
        self, process_delivery, endpoint_repo, message_repo, delivery_repo
    ) -> None:
        # A duplicate task must not re-stream an outcome that already went out.
        delivery = await _seed_delivery(endpoint_repo, message_repo, delivery_repo)
        assert await process_delivery.process(delivery.id) is not None  # first -> event

        assert await process_delivery.process(delivery.id) is None  # duplicate -> none


class TestScanPendingRetries:
    async def test_enqueues_only_due_pending_deliveries(
        self, scan_pending_retries, delivery_repo, task_queue
    ) -> None:
        now = datetime.now(UTC)
        due = MessageDelivery(
            webhook_message_id=uuid4(),
            endpoint_id=uuid4(),
            next_retry_at=now - timedelta(seconds=5),
        )
        not_due = MessageDelivery(
            webhook_message_id=uuid4(),
            endpoint_id=uuid4(),
            next_retry_at=now + timedelta(hours=1),
        )
        unclaimed = MessageDelivery(  # pending with no schedule: not the scan's job
            webhook_message_id=uuid4(), endpoint_id=uuid4()
        )
        dead = MessageDelivery(
            webhook_message_id=uuid4(),
            endpoint_id=uuid4(),
            status=DeliveryStatus.DEAD_LETTER,
            next_retry_at=now - timedelta(seconds=5),
        )
        for d in (due, not_due, unclaimed, dead):
            await delivery_repo.save(d)

        count = await scan_pending_retries.scan()

        assert count == 1
        assert task_queue.enqueued == [due.id]

    async def test_scanned_rows_are_claimed_and_not_reenqueued(
        self, scan_pending_retries, delivery_repo, task_queue
    ) -> None:
        # Overlapping Beat ticks must not re-emit a task for the same row: the
        # A lease prevents duplicate enqueueing without changing the retry time.
        due = MessageDelivery(
            webhook_message_id=uuid4(),
            endpoint_id=uuid4(),
            next_retry_at=datetime.now(UTC) - timedelta(seconds=5),
        )
        await delivery_repo.save(due)

        first = await scan_pending_retries.scan()
        second = await scan_pending_retries.scan()  # immediate next tick

        assert (first, second) == (1, 0)
        assert task_queue.enqueued == [due.id]  # exactly once
        claimed = await delivery_repo.get_by_id(due.id)
        assert claimed.next_retry_at == due.next_retry_at
        assert claimed.claimed_until > datetime.now(UTC)

    async def test_empty_scan_enqueues_nothing(
        self, scan_pending_retries, task_queue
    ) -> None:
        assert await scan_pending_retries.scan() == 0
        assert task_queue.enqueued == []
