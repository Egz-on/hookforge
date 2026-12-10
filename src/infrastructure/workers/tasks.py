"""Celery tasks — thin sync bridges into the async worker-side use cases.

Each task run builds its own engine/session and disposes it before returning:
`asyncio.run` creates a fresh event loop per invocation, and asyncpg connections
are bound to the loop they were created on, so nothing async may outlive the run.
The task owns its transaction boundary exactly like an HTTP request does
(`Database.session_scope` commits on success, rolls back on error).

KNOWN LIMITATION (worker execution model — deferred to a worker-hardening pass):
`process_delivery` holds one DB transaction (and its pooled connection + the
delivery row lock) open across the outbound HTTP POST, and builds a fresh engine
+ httpx client per invocation. At high delivery volume this thrashes the pool and
pins a connection for the request duration. The durable fix is a two-phase design
(atomically claim the row and commit, POST outside any transaction, record the
result in a second transaction) plus worker-process-lifetime pooled resources via
a `worker_process_init` hook — out of scope for the initial C-layer wiring.

The live-stream publish, by contrast, is already hardened here: `ProcessDelivery`
returns the pending `DeliveryStatusEvent` instead of publishing inline, and this
wrapper publishes it only AFTER the transaction commits (outside any transaction),
so a stalled Redis PUBLISH can never pin the DB connection/row lock or gate the
durable commit. The publish is best-effort by the port contract (never raises).
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from uuid import UUID

import httpx

from application.services.signature_service import SignatureService
from application.services.webhook_url_guard import WebhookUrlGuard
from application.use_cases.aggregate_delivery_stats import AggregateDeliveryStats
from application.use_cases.evaluate_alert_rules import EvaluateAlertRules
from application.use_cases.process_delivery import ProcessDelivery, ScanPendingRetries
from infrastructure.config.settings import get_settings
from infrastructure.database.connection import Database, RedisConnection
from infrastructure.database.repositories import (
    SqlAlchemyAlertNotificationRepository,
    SqlAlchemyAlertRuleRepository,
    SqlAlchemyDeliveryAttemptRepository,
    SqlAlchemyDeliveryStatsRepository,
    SqlAlchemyEndpointRepository,
    SqlAlchemyMessageDeliveryRepository,
    SqlAlchemyWebhookMessageRepository,
    SqlAlchemyWorkspaceRepository,
)
from infrastructure.http.dns_host_resolver import DnsHostResolver
from infrastructure.http.httpx_webhook_sender import HttpxWebhookSender
from infrastructure.notifications.mail_transport_factory import (
    build_notification_sender,
)
from infrastructure.observability.metrics import active_endpoints_count

# Importing the worker-observability module CONNECTS the Celery lifecycle signals
# (structured logging, Sentry, the metrics HTTP server, and request-id propagation);
# `record_delivery_metrics` is the per-attempt recorder called below.
from infrastructure.observability.worker import record_delivery_metrics
from infrastructure.realtime.redis_delivery_event_publisher import (
    RedisDeliveryEventPublisher,
)
from infrastructure.workers.celery_app import celery_app
from infrastructure.workers.celery_task_queue import CeleryTaskQueue

# How many trailing complete days the daily rollup re-seals each run. >1 so a missed
# Beat tick self-heals: N tolerates N-1 consecutive missed daily runs (see
# _aggregate_delivery_stats). Re-sealing is idempotent via upsert_daily's ON CONFLICT.
_ROLLUP_BACKFILL_DAYS = 3


@celery_app.task(name="hookforge.process_delivery")
def process_delivery_task(message_delivery_id: str) -> None:
    """One delivery attempt for one (message, endpoint) pair."""
    asyncio.run(_process_delivery(UUID(message_delivery_id)))


@celery_app.task(name="hookforge.scan_pending_retries")
def scan_pending_retries_task() -> int:
    """Beat tick: re-enqueue every delivery whose retry is due."""
    return asyncio.run(_scan_pending_retries())


@celery_app.task(name="hookforge.evaluate_alert_rules")
def evaluate_alert_rules_task() -> int:
    """Beat tick: evaluate every active alert rule; returns notifications sent."""
    return asyncio.run(_evaluate_alert_rules())


@celery_app.task(name="hookforge.aggregate_delivery_stats")
def aggregate_delivery_stats_task() -> int:
    """Beat tick (daily): seal yesterday into delivery_stats_daily; returns row count."""
    return asyncio.run(_aggregate_delivery_stats())


@celery_app.task(name="hookforge.refresh_active_endpoints_gauge")
def refresh_active_endpoints_gauge_task() -> int:
    """Beat tick: refresh the active_endpoints_count gauge; returns the count."""
    return asyncio.run(_refresh_active_endpoints_gauge())


async def _process_delivery(message_delivery_id: UUID) -> None:
    settings = get_settings()
    db = Database()
    redis_conn = RedisConnection()
    client = httpx.AsyncClient(
        timeout=httpx.Timeout(
            settings.http.total_timeout, connect=settings.http.connect_timeout
        ),
        verify=True,  # never disable TLS verification for "convenience"
        trust_env=False,  # an ambient proxy must not bypass destination pinning
        http2=False,
        limits=httpx.Limits(max_keepalive_connections=0),
    )
    try:
        async with db.session_scope() as session:
            use_case = ProcessDelivery(
                deliveries=SqlAlchemyMessageDeliveryRepository(session),
                messages=SqlAlchemyWebhookMessageRepository(session),
                endpoints=SqlAlchemyEndpointRepository(session),
                attempts=SqlAlchemyDeliveryAttemptRepository(session),
                sender=HttpxWebhookSender(
                    client,
                    max_response_body_bytes=settings.max_response_body_bytes,
                    total_deadline_seconds=settings.http.total_timeout,
                    url_guard=WebhookUrlGuard(
                        DnsHostResolver(),
                        allow_private_targets=settings.http.allow_private_targets,
                    ),
                ),
                signature_service=SignatureService(),
                retry_delays=settings.celery.retry_delays_seconds,
            )
            # process() returns the pending live-stream event; it publishes NOTHING
            # inline (that would pin the DB connection/row lock on a stalled PUBLISH).
            pending_event = await use_case.process(message_delivery_id)

        # Publish the live-stream event AFTER `session_scope` has committed, outside
        # any transaction: a stalled Redis PUBLISH can no longer pin the pooled DB
        # connection or the delivery row lock, nor gate the durable commit. The
        # publish is best-effort (the port never raises), so it can't fail the task
        # and re-deliver an already-succeeded delivery.
        if pending_event is not None:
            workspace_id, event = pending_event
            # Record the worker-origin metrics here (infrastructure), not in the use
            # case — the application layer never imports the Prometheus client. A
            # `None` pending_event is a duplicate/stale no-op and records nothing.
            record_delivery_metrics(event)
            await RedisDeliveryEventPublisher(redis_conn.get_client()).publish(
                workspace_id, event
            )
    finally:
        # Close each resource independently: three bare `await close()` calls would
        # skip the rest if an earlier one raised, leaking this task's asyncpg pool /
        # Redis client (both are built fresh per invocation). Nested try/finally
        # guarantees db.close() (engine.dispose()) always runs. Mirrors the lifespan.
        try:
            await client.aclose()
        finally:
            try:
                await redis_conn.close()
            finally:
                await db.close()


async def _evaluate_alert_rules() -> int:
    settings = get_settings()
    db = Database()
    try:
        # List active rule ids in a short read-only transaction, then evaluate each
        # rule in its OWN transaction. The alert email is irreversible, and its SENT
        # alert_notifications row is the cooldown ledger — committing that row per rule
        # makes the dedup state durable before the next rule/tick. A single pass-wide
        # transaction (the shape `scan_pending_retries` uses) would, on a commit failure
        # after a successful send, roll back every SENT row in the pass and re-send every
        # alert that fired on the next tick (see docs/faza4.md Decision #13, § In-depth H).
        # A per-rule failure aborts only the rules not yet processed; already-committed
        # rules stay inside their cooldown, so a Celery retry re-sends none of them.
        async with db.session_scope() as session:
            rules_repo = SqlAlchemyAlertRuleRepository(session)
            rule_ids = [rule.id for rule in await rules_repo.get_all_active()]
        # Transport chosen by EMAIL_TRANSPORT; stateless — reused per rule.
        notifier = build_notification_sender(settings)
        sent = 0
        for rule_id in rule_ids:
            async with db.session_scope() as session:
                use_case = EvaluateAlertRules(
                    rules=SqlAlchemyAlertRuleRepository(session),
                    notifications=SqlAlchemyAlertNotificationRepository(session),
                    deliveries=SqlAlchemyMessageDeliveryRepository(session),
                    notifier=notifier,
                    workspaces=SqlAlchemyWorkspaceRepository(session),
                    cooldown_seconds=settings.alert_cooldown_seconds,
                )
                if await use_case.evaluate_rule(rule_id):
                    sent += 1
        return sent
    finally:
        await db.close()


async def _aggregate_delivery_stats() -> int:
    db = Database()
    try:
        # Re-seal a trailing window of complete days, not just yesterday. The crontab
        # fires once daily and Celery replays a missed tick at most once, so sealing
        # only now-1day would drop a whole calendar day from analytics forever on any
        # Beat/worker downtime (the live window only covers today). Re-aggregating the
        # last few days is cheap and idempotent (upsert_daily ON CONFLICT), so runs
        # overlap and self-heal up to _ROLLUP_BACKFILL_DAYS-1 consecutive missed ticks.
        today = datetime.now(UTC).date()
        async with db.session_scope() as session:
            use_case = AggregateDeliveryStats(
                stats=SqlAlchemyDeliveryStatsRepository(session),
            )
            sealed = 0
            for days_ago in range(1, _ROLLUP_BACKFILL_DAYS + 1):
                sealed += await use_case.aggregate(today - timedelta(days=days_ago))
            return sealed
    finally:
        await db.close()


async def _refresh_active_endpoints_gauge() -> int:
    """Count active endpoints (all workspaces — this gauge carries NO workspace label,
    faza6 §K) and publish the value to the `active_endpoints_count` gauge. Runs in a
    worker child; in multiprocess mode the exposition server surfaces the latest value.
    """
    db = Database()
    try:
        async with db.session_scope() as session:
            count = await SqlAlchemyEndpointRepository(session).count_active()
        active_endpoints_count.set(count)
        return count
    finally:
        await db.close()


async def _scan_pending_retries() -> int:
    settings = get_settings()
    db = Database()
    try:
        async with db.session_scope() as session:
            use_case = ScanPendingRetries(
                deliveries=SqlAlchemyMessageDeliveryRepository(session),
                task_queue=CeleryTaskQueue(),
                batch_size=settings.celery.scan_batch_size,
            )
            return await use_case.scan()
    finally:
        await db.close()
