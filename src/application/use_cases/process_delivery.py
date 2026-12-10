"""Worker-side use cases: ProcessDelivery (one HTTP try) and ScanPendingRetries (Beat).

ProcessDelivery performs exactly one delivery attempt: begin_attempt → sign →
POST through the WebhookSender port → append a DeliveryAttempt log row →
mark_success / mark_failed → schedule_retry or mark_dead_letter. The retry does
NOT re-enqueue itself: it only writes next_retry_at, and ScanPendingRetries (run
periodically by Celery Beat) re-enqueues whatever is due. That keeps retry state
in the DB — durable across worker restarts and broker loss.

The queue is at-least-once, so process() is guarded to be idempotent: a
duplicate or stale task against a delivery that is no longer PENDING is a no-op
— terminal states (success, dead_letter) are never resurrected.

process() does NOT publish the live-stream event itself: publishing inline would
run a Redis PUBLISH inside the worker's open SELECT...FOR UPDATE transaction,
pinning the pooled DB connection + the delivery row lock (and gating the durable
commit) on a stalled broker. Instead it RETURNS the pending event as
`(workspace_id, DeliveryStatusEvent)`; the Celery wrapper publishes it only after
the transaction commits. This keeps the publisher dependency out of the use case.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from uuid import UUID

from application.dtos.analytics_dtos import DeliveryStatusEvent
from application.ports.task_queue import TaskQueue
from application.ports.webhook_sender import WebhookSender
from application.services.signature_service import SignatureService
from domain.entities.delivery_attempt import DeliveryAttempt
from domain.entities.message_delivery import DeliveryStatus
from domain.exceptions.domain_exceptions import MessageDeliveryNotFoundError
from domain.repositories.delivery_attempt_repository import DeliveryAttemptRepository
from domain.repositories.endpoint_repository import EndpointRepository
from domain.repositories.message_delivery_repository import MessageDeliveryRepository
from domain.repositories.webhook_message_repository import WebhookMessageRepository

_SIGNATURE_HEADER = "X-Hookforge-Signature"

# The `error` reason on a dead-letter that never POSTed (the endpoint was inactive when
# the task ran). The worker's metrics recorder reads it to tell a no-HTTP dead-letter
# apart from a dead-letter after a real attempt, so the latency histogram never gets a
# spurious 0-second observation.
INACTIVE_ENDPOINT_ERROR = "endpoint_inactive"

# How long a scanned row stays "claimed" before it becomes due again. Must exceed
# the Beat tick (~30s) so overlapping ticks don't re-enqueue the same row; if the
# emitted task is lost anyway, the claim expiring makes the row due again — the
# scan is self-healing either way.
_SCAN_CLAIM_SECONDS = 60
_DEFAULT_SCAN_BATCH = 500

# The deferred live-stream publish: (workspace_id, event). The wrapper publishes it
# after the commit; `None` means "nothing to stream" (a no-op / non-attempt path).
PendingLiveEvent = tuple[UUID, DeliveryStatusEvent]


def _error_reason(status_code: int | None) -> str:
    """Short, safe reason for the live stream — never the response body/payload."""
    return f"http_{status_code}" if status_code is not None else "transport_error"


class ProcessDelivery:
    def __init__(
        self,
        deliveries: MessageDeliveryRepository,
        messages: WebhookMessageRepository,
        endpoints: EndpointRepository,
        attempts: DeliveryAttemptRepository,
        sender: WebhookSender,
        signature_service: SignatureService,
        retry_delays: tuple[float, ...] | None = None,
    ) -> None:
        self._deliveries = deliveries
        self._messages = messages
        self._endpoints = endpoints
        self._attempts = attempts
        self._sender = sender
        self._signature_service = signature_service
        self._retry_delays = retry_delays

    async def process(self, message_delivery_id: UUID) -> PendingLiveEvent | None:
        # Row-locked read: two duplicate/at-least-once tasks for the same delivery
        # serialize here, so only one performs the attempt (the other no-ops on the
        # non-pending status below).
        delivery = await self._deliveries.get_for_update(message_delivery_id)
        if delivery is None:
            raise MessageDeliveryNotFoundError(
                f"Delivery {message_delivery_id} not found"
            )
        if delivery.status != DeliveryStatus.PENDING:
            # Duplicate/stale task (at-least-once queue): the delivery already
            # reached success or dead_letter — never resurrect a terminal state,
            # and never re-stream an outcome that already went out.
            return None
        # At-least-once queues may contain stale tasks after a failed attempt.
        # Only the durable due time can authorize another attempt; a queue lease
        # must never shorten the receiver's backoff.
        if delivery.next_retry_at is not None and delivery.next_retry_at > datetime.now(
            UTC
        ):
            return None

        message = await self._messages.get_by_id(delivery.webhook_message_id)
        endpoint = await self._endpoints.get_by_id(delivery.endpoint_id)
        if message is None or endpoint is None:
            # A dangling delivery (message/endpoint row gone) — FKs in the DB make
            # this near-impossible; surfacing loudly beats retrying forever.
            raise MessageDeliveryNotFoundError(
                f"Delivery {message_delivery_id} references a missing message or endpoint"
            )
        if not endpoint.is_active:
            # The receiver opted out (or the circuit breaker tripped) after this
            # delivery was scheduled: don't POST, close the delivery out. No attempt
            # happened, so there is no attempt outcome to stream (mirrors the inline
            # design, where the publish sat after begin_attempt).
            delivery.mark_dead_letter()
            await self._deliveries.save(delivery)
            # Announce this terminal dead-letter on the live stream too — the
            # retry-exhaustion path streams, so a breaker-tripped dead-letter must as
            # well, or the dashboard silently misses a whole class of failures. No HTTP
            # happened here: no status code, zero latency. Published after commit by the
            # Celery wrapper, like every other outcome (returned, never published here).
            event = DeliveryStatusEvent(
                delivery_id=delivery.id,
                endpoint_id=endpoint.id,
                status=DeliveryStatus.DEAD_LETTER.value,
                latency_ms=0,
                error=INACTIVE_ENDPOINT_ERROR,
            )
            return endpoint.workspace_id, event

        attempt_number = delivery.begin_attempt()

        # The consumer deduplicates by message id (at-least-once contract), so the
        # envelope must carry it. sort_keys keeps the bytes deterministic even after
        # a JSONB round-trip reorders the payload's keys. The payload is guaranteed
        # serializable — DispatchEvent validates it at the API edge.
        body = json.dumps(
            {
                "id": str(message.id),
                "event_type": message.event_type.value,
                "payload": message.payload,
            },
            separators=(",", ":"),
            sort_keys=True,
        ).encode()
        timestamp = int(datetime.now(UTC).timestamp())
        headers = {
            "Content-Type": "application/json",
            _SIGNATURE_HEADER: self._signature_service.sign(
                body, endpoint.secret, timestamp
            ),
        }

        result = await self._sender.post(endpoint.url.value, body, headers)

        status_code = result.status_code
        succeeded = status_code is not None and 200 <= status_code < 300

        # Append-only forensics first — the attempt row exists whatever happens next.
        await self._attempts.save(
            DeliveryAttempt(
                message_delivery_id=delivery.id,
                attempt_number=attempt_number,
                status=DeliveryStatus.SUCCESS if succeeded else DeliveryStatus.FAILED,
                http_status_code=status_code,
                response_body=result.body_snippet,
                latency_ms=result.latency_ms,
            )
        )

        if succeeded and status_code is not None:
            delivery.mark_success(status_code, result.latency_ms)
            if endpoint.failure_count:
                # Targeted atomic reset — NOT endpoints.save(), which would merge
                # the stale aggregate back over any concurrent user edit.
                await self._endpoints.reset_failure_count(endpoint.id)
            # The event carries the outcome of THIS attempt, not delivery.status:
            # a retryable failure resets the row to PENDING, but the stream must
            # still report "failed" (never "pending").
            event_status = DeliveryStatus.SUCCESS
        else:
            delivery.mark_failed(status_code, result.latency_ms)
            if delivery.can_retry():
                delivery.schedule_retry(self._retry_delays)
                event_status = DeliveryStatus.FAILED
            else:
                delivery.mark_dead_letter()
                event_status = DeliveryStatus.DEAD_LETTER
            # Atomic increment + conditional breaker trip in the DB. If it trips,
            # this endpoint's remaining deliveries dead-letter via the inactive
            # guard above on their next run.
            await self._endpoints.record_delivery_failure(
                endpoint.id, endpoint.max_failure_count
            )

        await self._deliveries.save(delivery)

        # Hardened live-stream boundary: DON'T publish here (that would pin the DB
        # connection + row lock on a stalled Redis PUBLISH inside the still-open
        # transaction). Return the event; the Celery wrapper publishes it after the
        # commit. See this module's docstring. `error` is a short, safe reason
        # (`http_<code>` / `transport_error`) — never the receiver's response body
        # or the webhook payload.
        event = DeliveryStatusEvent(
            delivery_id=delivery.id,
            endpoint_id=endpoint.id,
            status=event_status.value,
            latency_ms=result.latency_ms,
            error=None if succeeded else _error_reason(status_code),
        )
        return endpoint.workspace_id, event


class ScanPendingRetries:
    """Re-enqueue every delivery whose retry is due — called by Celery Beat.

    The heavy lifting (the partial index scan + FOR UPDATE SKIP LOCKED so two
    overlapping ticks never grab the same row) lives in the repository impl.
    Each enqueued row gets a separate expiring claimed_until lease, so a row
    is only ever re-enqueued after the previous task had its chance to run.
    """

    def __init__(
        self,
        deliveries: MessageDeliveryRepository,
        task_queue: TaskQueue,
        batch_size: int = _DEFAULT_SCAN_BATCH,
    ) -> None:
        self._deliveries = deliveries
        self._task_queue = task_queue
        self._batch_size = batch_size

    async def scan(self) -> int:
        now = datetime.now(UTC)
        due = await self._deliveries.get_pending_retries(
            due_before=now, limit=self._batch_size
        )
        for delivery in due:
            delivery.claimed_until = now + timedelta(seconds=_SCAN_CLAIM_SECONDS)
            await self._deliveries.save(delivery)
            await self._task_queue.enqueue_delivery(delivery.id)
        return len(due)
