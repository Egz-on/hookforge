"""Integration tests for the Phase 4 repositories and worker use cases — real Postgres.

Covers the plan's section-C/E checklist: rollup correctness (real percentile_cont),
the attempt-based window queries, alert fire + cooldown against seeded failures, and
replay creating a fresh message+delivery+replay_job while leaving the original untouched.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from application.ports.notification_sender import NotificationSender
from application.ports.task_queue import TaskQueue
from application.use_cases.aggregate_delivery_stats import AggregateDeliveryStats
from application.use_cases.evaluate_alert_rules import EvaluateAlertRules
from application.use_cases.replay_delivery import ReplayDelivery
from domain.entities.alert_notification import AlertNotificationStatus
from domain.entities.alert_rule import AlertChannel, AlertDestination, AlertRule
from domain.entities.delivery_attempt import DeliveryAttempt
from domain.entities.endpoint import Endpoint, EndpointURL, EventType
from domain.entities.message_delivery import DeliveryStatus, MessageDelivery
from domain.entities.user import Email, User
from domain.entities.webhook_message import WebhookMessage
from domain.entities.workspace import Workspace
from domain.repositories.delivery_stats_repository import DeliveryStatsRollup
from infrastructure.database.models import (
    AlertNotificationModel,
    AlertRuleModel,
    DeliveryAttemptModel,
    DeliveryStatsDailyModel,
    EndpointModel,
    MessageDeliveryModel,
    ReplayJobModel,
    WebhookMessageModel,
    UserModel,
    WorkspaceModel,
)
from infrastructure.database.repositories import (
    SqlAlchemyAlertNotificationRepository,
    SqlAlchemyAlertRuleRepository,
    SqlAlchemyDeliveryAttemptRepository,
    SqlAlchemyDeliveryStatsRepository,
    SqlAlchemyEndpointRepository,
    SqlAlchemyMessageDeliveryRepository,
    SqlAlchemyReplayJobRepository,
    SqlAlchemyUserRepository,
    SqlAlchemyWebhookMessageRepository,
    SqlAlchemyWorkspaceRepository,
)

pytestmark = pytest.mark.integration

EVENT = EventType("order.created")


class _RecordingNotifier(NotificationSender):
    def __init__(self) -> None:
        self.calls: list[tuple[str, str]] = []

    async def send(
        self, channel: AlertChannel, destination: str, subject: str, body: str
    ) -> None:
        self.calls.append((destination, subject))


class _RecordingQueue(TaskQueue):
    def __init__(self) -> None:
        self.enqueued: list[UUID] = []

    async def enqueue_delivery(self, message_delivery_id: UUID) -> None:
        self.enqueued.append(message_delivery_id)


async def _seed_workspace(session: AsyncSession) -> tuple[UUID, UUID]:
    """Seed the FK chain: workspace + its owner. Returns (workspace_id, user_id)."""
    user = User(email=Email(f"o-{uuid4().hex[:8]}@example.com"), password_hash="h")
    workspace = Workspace(name="Acme", owner_id=user.id)
    await SqlAlchemyUserRepository(session).save(user)
    await SqlAlchemyWorkspaceRepository(session).save(workspace)
    return workspace.id, user.id


async def _seed_endpoint(session: AsyncSession, workspace_id: UUID) -> UUID:
    endpoint = Endpoint(
        workspace_id=workspace_id,
        url=EndpointURL("https://receiver.example.com/hooks"),
        secret="whsec_x",
        event_types=[EVENT],
    )
    await SqlAlchemyEndpointRepository(session).save(endpoint)
    return endpoint.id


async def _seed_delivery(
    session: AsyncSession,
    workspace_id: UUID,
    endpoint_id: UUID,
    *,
    status: DeliveryStatus = DeliveryStatus.PENDING,
    message_created_at: datetime | None = None,
) -> UUID:
    message = WebhookMessage(
        workspace_id=workspace_id, event_type=EVENT, payload={"x": 1}
    )
    if message_created_at is not None:
        message.created_at = message_created_at
    await SqlAlchemyWebhookMessageRepository(session).save(message)
    delivery = MessageDelivery(
        webhook_message_id=message.id, endpoint_id=endpoint_id, status=status
    )
    await SqlAlchemyMessageDeliveryRepository(session).save(delivery)
    return delivery.id


async def _seed_attempt(
    session: AsyncSession,
    delivery_id: UUID,
    *,
    status: DeliveryStatus,
    latency_ms: int | None,
    http_status_code: int | None,
    attempted_at: datetime,
    attempt_number: int = 1,
) -> None:
    attempt = DeliveryAttempt(
        message_delivery_id=delivery_id,
        attempt_number=attempt_number,
        status=status,
        http_status_code=http_status_code,
        latency_ms=latency_ms,
        attempted_at=attempted_at,
    )
    await SqlAlchemyDeliveryAttemptRepository(session).save(attempt)


class TestDeliveryStatsRollup:
    async def test_aggregate_counts_and_percentiles(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id, _ = await _seed_workspace(db_session)
        endpoint_id = await _seed_endpoint(db_session, workspace_id)
        delivery_id = await _seed_delivery(db_session, workspace_id, endpoint_id)

        stat_date = date(2026, 6, 15)
        noon = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
        # 3 success (latency 10/20/30) + 2 failed (latency 40/50). Percentiles are
        # success-only, so the failed latencies are excluded: over [10, 20, 30],
        # p50=20 and p95=29 (percentile_cont interpolates: 20 + 0.9*(30-20)).
        for i, lat in enumerate([10, 20, 30]):
            await _seed_attempt(
                db_session,
                delivery_id,
                status=DeliveryStatus.SUCCESS,
                latency_ms=lat,
                http_status_code=200,
                attempted_at=noon,
                attempt_number=i + 1,
            )
        for i, lat in enumerate([40, 50]):
            await _seed_attempt(
                db_session,
                delivery_id,
                status=DeliveryStatus.FAILED,
                latency_ms=lat,
                http_status_code=500,
                attempted_at=noon,
                attempt_number=i + 10,
            )

        rows = await SqlAlchemyDeliveryStatsRepository(db_session).aggregate_for_date(
            stat_date
        )

        assert len(rows) == 1
        row = rows[0]
        assert (row.workspace_id, row.endpoint_id) == (workspace_id, endpoint_id)
        assert (row.success_count, row.failure_count) == (3, 2)
        assert row.p50_latency_ms == 20  # success-only median of [10, 20, 30]
        assert row.p95_latency_ms == 29  # success-only p95 of [10, 20, 30]

    async def test_aggregate_use_case_seals_the_day_and_is_readable(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id, _ = await _seed_workspace(db_session)
        endpoint_id = await _seed_endpoint(db_session, workspace_id)
        delivery_id = await _seed_delivery(db_session, workspace_id, endpoint_id)
        stat_date = date(2026, 6, 15)
        noon = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
        await _seed_attempt(
            db_session,
            delivery_id,
            status=DeliveryStatus.SUCCESS,
            latency_ms=100,
            http_status_code=200,
            attempted_at=noon,
        )
        await _seed_attempt(
            db_session,
            delivery_id,
            status=DeliveryStatus.FAILED,
            latency_ms=300,
            http_status_code=500,
            attempted_at=noon,
            attempt_number=2,
        )

        repo = SqlAlchemyDeliveryStatsRepository(db_session)
        sealed = await AggregateDeliveryStats(repo).aggregate(stat_date)
        assert sealed == 1  # one (workspace, endpoint) rollup written

        overview = await repo.overview(workspace_id)
        assert (overview.success_count, overview.failure_count) == (1, 1)

    async def test_upsert_is_idempotent_on_the_natural_key(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id, _ = await _seed_workspace(db_session)
        endpoint_id = await _seed_endpoint(db_session, workspace_id)
        repo = SqlAlchemyDeliveryStatsRepository(db_session)
        stat_date = date(2026, 6, 15)

        first = DeliveryStatsRollup(
            workspace_id, endpoint_id, stat_date, 5, 1, 100, 200
        )
        second = DeliveryStatsRollup(
            workspace_id, endpoint_id, stat_date, 9, 3, 110, 240
        )
        await repo.upsert_daily([first])
        await repo.upsert_daily([second])  # same key -> overwrite, not a duplicate row

        agg = await repo.by_endpoint(workspace_id, endpoint_id)
        assert (agg.success_count, agg.failure_count) == (9, 3)

        total = await db_session.scalar(
            select(func.count()).select_from(DeliveryStatsDailyModel)
        )
        assert total == 1

    async def test_overview_and_by_endpoint_fold_history_in_sql(
        self, db_session: AsyncSession
    ) -> None:
        # The dashboard reads must SUM the whole sealed history server-side, never
        # return one row per day. Seed three sealed rows (two days on ep1, one on ep2
        # with no measured latencies) and assert the single folded aggregate: counts
        # add across days/endpoints, and each percentile is carried as a volume-weighted
        # numerator/denominator that excludes the no-latency row.
        workspace_id, _ = await _seed_workspace(db_session)
        ep1 = await _seed_endpoint(db_session, workspace_id)
        ep2 = await _seed_endpoint(db_session, workspace_id)
        repo = SqlAlchemyDeliveryStatsRepository(db_session)
        await repo.upsert_daily(
            [
                DeliveryStatsRollup(
                    workspace_id, ep1, date(2026, 6, 1), 90, 10, 100, 200
                ),
                DeliveryStatsRollup(
                    workspace_id, ep1, date(2026, 6, 2), 40, 10, 300, 500
                ),
                DeliveryStatsRollup(
                    workspace_id, ep2, date(2026, 6, 1), 20, 0, None, None
                ),
            ]
        )

        overview = await repo.overview(workspace_id)
        assert (overview.success_count, overview.failure_count) == (150, 20)
        # Weights are (success + failure); the null-latency ep2 row contributes to
        # neither percentile numerator nor denominator.
        assert overview.p50_weight == 150  # 100 (ep1 day1) + 50 (ep1 day2)
        assert overview.p50_weighted_sum == 100 * 100 + 300 * 50  # 25000
        assert overview.p95_weight == 150
        assert overview.p95_weighted_sum == 200 * 100 + 500 * 50  # 45000

        # by_endpoint folds only that endpoint's days.
        ep1_agg = await repo.by_endpoint(workspace_id, ep1)
        assert (ep1_agg.success_count, ep1_agg.failure_count) == (130, 20)
        assert ep1_agg.p50_weighted_sum == 25000
        assert ep1_agg.p50_weight == 150

    async def test_latest_stat_date_anchors_the_live_window(
        self, db_session: AsyncSession
    ) -> None:
        # AnalyticsUseCases starts the live window at the day AFTER this, so the sealed
        # rollups and the live scan partition time with no gap/overlap.
        workspace_id, _ = await _seed_workspace(db_session)
        ep1 = await _seed_endpoint(db_session, workspace_id)
        ep2 = await _seed_endpoint(db_session, workspace_id)
        repo = SqlAlchemyDeliveryStatsRepository(db_session)

        # No sealed rows yet -> None (the use case then covers all history).
        assert await repo.latest_stat_date(workspace_id) is None

        await repo.upsert_daily(
            [
                DeliveryStatsRollup(workspace_id, ep1, date(2026, 6, 1), 1, 0, 10, 20),
                DeliveryStatsRollup(workspace_id, ep1, date(2026, 6, 3), 1, 0, 10, 20),
                DeliveryStatsRollup(workspace_id, ep2, date(2026, 6, 2), 1, 0, 10, 20),
            ]
        )

        # Workspace-wide: MAX across all endpoints/days; per-endpoint: only its days.
        assert await repo.latest_stat_date(workspace_id) == date(2026, 6, 3)
        assert await repo.latest_stat_date(workspace_id, ep1) == date(2026, 6, 3)
        assert await repo.latest_stat_date(workspace_id, ep2) == date(2026, 6, 2)

        # Another workspace sees none of it (tenant scope).
        other_ws, _ = await _seed_workspace(db_session)
        assert await repo.latest_stat_date(other_ws) is None


class TestMessageDeliveryQueries:
    async def test_count_failures_since_window_and_scope(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id, _ = await _seed_workspace(db_session)
        other_ws, _ = await _seed_workspace(db_session)
        endpoint_id = await _seed_endpoint(db_session, workspace_id)
        other_ep = await _seed_endpoint(db_session, other_ws)
        delivery_id = await _seed_delivery(db_session, workspace_id, endpoint_id)
        delivery_2 = await _seed_delivery(db_session, workspace_id, endpoint_id)
        other_delivery = await _seed_delivery(db_session, other_ws, other_ep)

        now = datetime.now(UTC)
        # The count is of distinct FAILING DELIVERIES, not raw attempts: delivery_id
        # fails twice inside the window (a retry) but must count once, delivery_2 fails
        # once inside the window, delivery_id also fails once outside, and there is a
        # success inside. Expected in-window distinct failures: {delivery_id, delivery_2}
        # = 2 (NOT 3 attempts).
        await _seed_attempt(
            db_session,
            delivery_id,
            status=DeliveryStatus.FAILED,
            latency_ms=10,
            http_status_code=500,
            attempted_at=now - timedelta(minutes=5),
            attempt_number=1,
        )
        await _seed_attempt(
            db_session,
            delivery_id,
            status=DeliveryStatus.FAILED,
            latency_ms=10,
            http_status_code=500,
            attempted_at=now - timedelta(minutes=8),
            attempt_number=2,
        )
        await _seed_attempt(
            db_session,
            delivery_2,
            status=DeliveryStatus.FAILED,
            latency_ms=10,
            http_status_code=500,
            attempted_at=now - timedelta(minutes=6),
            attempt_number=1,
        )
        await _seed_attempt(
            db_session,
            delivery_id,
            status=DeliveryStatus.FAILED,
            latency_ms=10,
            http_status_code=500,
            attempted_at=now - timedelta(minutes=90),
            attempt_number=3,
        )
        await _seed_attempt(
            db_session,
            delivery_id,
            status=DeliveryStatus.SUCCESS,
            latency_ms=10,
            http_status_code=200,
            attempted_at=now - timedelta(minutes=5),
            attempt_number=4,
        )
        # Another workspace's failure inside the window must not be counted.
        await _seed_attempt(
            db_session,
            other_delivery,
            status=DeliveryStatus.FAILED,
            latency_ms=10,
            http_status_code=500,
            attempted_at=now - timedelta(minutes=5),
            attempt_number=1,
        )

        repo = SqlAlchemyMessageDeliveryRepository(db_session)
        since = now - timedelta(minutes=30)
        assert await repo.count_failures_since(workspace_id, None, since) == 2
        assert await repo.count_failures_since(workspace_id, endpoint_id, since) == 2
        assert await repo.count_failures_since(workspace_id, other_ep, since) == 0

    async def test_live_stats_and_failure_reasons_and_last_failure(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id, _ = await _seed_workspace(db_session)
        endpoint_id = await _seed_endpoint(db_session, workspace_id)
        delivery_id = await _seed_delivery(db_session, workspace_id, endpoint_id)
        now = datetime.now(UTC)

        await _seed_attempt(
            db_session,
            delivery_id,
            status=DeliveryStatus.SUCCESS,
            latency_ms=100,
            http_status_code=200,
            attempted_at=now - timedelta(minutes=1),
            attempt_number=1,
        )
        last_fail = now - timedelta(minutes=2)
        await _seed_attempt(
            db_session,
            delivery_id,
            status=DeliveryStatus.FAILED,
            latency_ms=200,
            http_status_code=503,
            attempted_at=last_fail,
            attempt_number=2,
        )
        await _seed_attempt(
            db_session,
            delivery_id,
            status=DeliveryStatus.FAILED,
            latency_ms=None,
            http_status_code=None,
            attempted_at=now - timedelta(minutes=3),
            attempt_number=3,
        )

        repo = SqlAlchemyMessageDeliveryRepository(db_session)
        since = now - timedelta(hours=24)
        live = await repo.live_stats(workspace_id, endpoint_id, since)

        assert (live.success_count, live.failure_count) == (1, 2)
        # Percentiles are success-only: the failed attempt's 200ms is excluded, so the
        # population is just the one success (100ms). Mixing in failure latency (a
        # timeout/transport error) would overstate healthy response time.
        assert live.p50_latency_ms == 100
        assert live.failure_reasons == {"5xx": 1, "transport_error": 1}

        last = await repo.last_failure_at(workspace_id, endpoint_id)
        assert last is not None
        assert abs((last - last_fail).total_seconds()) < 1

    async def test_list_filtered_scopes_and_orders(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id, _ = await _seed_workspace(db_session)
        other_ws, _ = await _seed_workspace(db_session)
        endpoint_id = await _seed_endpoint(db_session, workspace_id)
        other_ep = await _seed_endpoint(db_session, other_ws)

        old = datetime.now(UTC) - timedelta(hours=2)
        new = datetime.now(UTC) - timedelta(minutes=5)
        d_old = await _seed_delivery(
            db_session, workspace_id, endpoint_id, message_created_at=old
        )
        d_new = await _seed_delivery(
            db_session,
            workspace_id,
            endpoint_id,
            status=DeliveryStatus.SUCCESS,
            message_created_at=new,
        )
        await _seed_delivery(db_session, other_ws, other_ep)  # different workspace

        repo = SqlAlchemyMessageDeliveryRepository(db_session)
        all_rows = await repo.list_filtered(workspace_id)
        assert [r.id for r in all_rows] == [d_new, d_old]  # newest first, ws-scoped

        only_success = await repo.list_filtered(
            workspace_id, status=DeliveryStatus.SUCCESS
        )
        assert [r.id for r in only_success] == [d_new]

    async def test_list_filtered_date_range_and_pagination(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id, _ = await _seed_workspace(db_session)
        endpoint_id = await _seed_endpoint(db_session, workspace_id)
        now = datetime.now(UTC)
        # Three deliveries at distinct event times (newest -> oldest): d0, d1, d2.
        ids = [
            await _seed_delivery(
                db_session,
                workspace_id,
                endpoint_id,
                message_created_at=now - timedelta(minutes=m),
            )
            for m in (1, 30, 120)
        ]
        repo = SqlAlchemyMessageDeliveryRepository(db_session)

        # Date range excludes the 2h-old row; newest first.
        windowed = await repo.list_filtered(
            workspace_id, since=now - timedelta(hours=1)
        )
        assert [r.id for r in windowed] == [ids[0], ids[1]]

        # Pagination is stable: page 1 then page 2 partition the full ordering.
        page1 = await repo.list_filtered(workspace_id, limit=2, offset=0)
        page2 = await repo.list_filtered(workspace_id, limit=2, offset=2)
        assert [r.id for r in page1] == [ids[0], ids[1]]
        assert [r.id for r in page2] == [ids[2]]


async def _count_sent(session: AsyncSession, rule_id: UUID) -> int:
    return await session.scalar(  # type: ignore[return-value]
        select(func.count())
        .select_from(AlertNotificationModel)
        .where(
            AlertNotificationModel.alert_rule_id == rule_id,
            AlertNotificationModel.status == AlertNotificationStatus.SENT,
        )
    )


async def _seed_fireable_rule(
    session: AsyncSession, workspace_id: UUID, destination: str
) -> AlertRule:
    """Seed an endpoint with 3 distinct failing deliveries in the window + a rule that
    fires at threshold 3, so `evaluate_rule` will send for it."""
    endpoint_id = await _seed_endpoint(session, workspace_id)
    now = datetime.now(UTC)
    for i in range(3):
        delivery_id = await _seed_delivery(session, workspace_id, endpoint_id)
        await _seed_attempt(
            session,
            delivery_id,
            status=DeliveryStatus.FAILED,
            latency_ms=10,
            http_status_code=500,
            attempted_at=now - timedelta(minutes=i + 1),
            attempt_number=1,
        )
    rule = AlertRule(
        workspace_id=workspace_id,
        failure_threshold=3,
        window_minutes=60,
        channel=AlertChannel.EMAIL,
        destination=AlertDestination(destination, AlertChannel.EMAIL),
        endpoint_id=endpoint_id,
    )
    await SqlAlchemyAlertRuleRepository(session).save(rule)
    return rule


class TestEvaluateAlertRulesIntegration:
    async def test_rule_reread_refreshes_a_cached_pre_lock_value(
        self, db_session: AsyncSession
    ) -> None:
        workspace, _ = await _seed_workspace(db_session)
        rule = await _seed_fireable_rule(db_session, workspace, "ops@example.com")
        cached = await db_session.get(AlertRuleModel, rule.id)
        assert cached is not None and cached.is_active
        # Keep the pre-lock ORM identity alive while changing the database value.
        # This models an edit committed by another transaction while the evaluator
        # waits for the workspace lock, without relying on identity-map eviction.
        await db_session.execute(
            update(AlertRuleModel)
            .where(AlertRuleModel.id == rule.id)
            .values(is_active=False)
            .execution_options(synchronize_session=False)
        )
        refreshed = await SqlAlchemyAlertRuleRepository(db_session).get_by_id(rule.id)
        assert refreshed is not None and not refreshed.is_active

    @pytest.mark.security
    async def test_shared_destination_cooldown_persists_after_rule_changes(
        self, db_session: AsyncSession
    ) -> None:
        workspace, _ = await _seed_workspace(db_session)
        original = await _seed_fireable_rule(db_session, workspace, "ops@example.com")
        rules = SqlAlchemyAlertRuleRepository(db_session)
        notes = SqlAlchemyAlertNotificationRepository(db_session)
        notifier = _RecordingNotifier()
        evaluator = EvaluateAlertRules(
            rules,
            notes,
            SqlAlchemyMessageDeliveryRepository(db_session),
            notifier,
            SqlAlchemyWorkspaceRepository(db_session),
        )
        assert await evaluator.evaluate_rule(original.id)
        original.destination = AlertDestination("new@example.com", AlertChannel.EMAIL)
        await rules.save(original)
        replacement = await _seed_fireable_rule(
            db_session, workspace, "OPS@example.com"
        )
        assert not await evaluator.evaluate_rule(replacement.id)
        # A never-fired replacement can be deleted and recreated; neither action
        # erases the cooldown of the original destination.
        await rules.delete(replacement.id)
        recreated = await _seed_fireable_rule(db_session, workspace, "ops@example.com")
        assert not await evaluator.evaluate_rule(recreated.id)
        assert len(notifier.calls) == 1
        assert await notes.last_sent_for_destination(
            workspace, "email", "OPS@example.com"
        )
        assert (
            await notes.last_sent_for_destination(uuid4(), "email", "ops@example.com")
            is None
        )

    @pytest.mark.security
    async def test_two_evaluators_cannot_send_twice_to_one_destination(
        self, db_engine: AsyncEngine
    ) -> None:
        # Committed seed data is needed for independent concurrent transactions.
        async with AsyncSession(db_engine) as seed, seed.begin():
            workspace, owner = await _seed_workspace(seed)
            first = await _seed_fireable_rule(seed, workspace, "ops@example.com")
            second = await _seed_fireable_rule(seed, workspace, "OPS@example.com")

        first_sending = asyncio.Event()
        release_send = asyncio.Event()
        second_lock_attempt = asyncio.Event()
        second_pid = None

        class BlockingNotifier(_RecordingNotifier):
            async def send(self, channel, destination, subject, body):
                await super().send(channel, destination, subject, body)
                first_sending.set()
                await release_send.wait()

        class ObservedWorkspaceRepository(SqlAlchemyWorkspaceRepository):
            async def get_for_update(self, workspace_id):
                nonlocal second_pid
                second_pid = await self._session.scalar(select(func.pg_backend_pid()))
                second_lock_attempt.set()
                return await super().get_for_update(workspace_id)

        notifier = BlockingNotifier()

        async def evaluate(rule_id, observe=False):
            async with AsyncSession(db_engine) as session, session.begin():
                return await EvaluateAlertRules(
                    SqlAlchemyAlertRuleRepository(session),
                    SqlAlchemyAlertNotificationRepository(session),
                    SqlAlchemyMessageDeliveryRepository(session),
                    notifier,
                    ObservedWorkspaceRepository(session)
                    if observe
                    else SqlAlchemyWorkspaceRepository(session),
                ).evaluate_rule(rule_id)

        jobs = []
        try:
            jobs.append(asyncio.create_task(evaluate(first.id)))
            await asyncio.wait_for(first_sending.wait(), 5)
            jobs.append(asyncio.create_task(evaluate(second.id, observe=True)))
            await asyncio.wait_for(second_lock_attempt.wait(), 5)
            # Observe the real second database connection waiting on the lock,
            # rather than assuming both coroutines happened to overlap.
            async with asyncio.timeout(5), db_engine.connect() as observer:
                while True:
                    await observer.execute(text("SELECT pg_stat_clear_snapshot()"))
                    state = await observer.scalar(
                        text(
                            "SELECT wait_event_type FROM pg_stat_activity WHERE pid = :pid"
                        ),
                        {"pid": second_pid},
                    )
                    if state == "Lock":
                        break
                    assert len(notifier.calls) == 1
                    await asyncio.sleep(0.01)
            release_send.set()
            assert await asyncio.wait_for(asyncio.gather(*jobs), 5) == [True, False]
            assert len(notifier.calls) == 1
        finally:
            release_send.set()
            await asyncio.gather(*jobs, return_exceptions=True)
            # Delete only this test's committed FK chain, in dependency order.
            async with AsyncSession(db_engine) as cleanup, cleanup.begin():
                rule_ids = select(AlertRuleModel.id).where(
                    AlertRuleModel.workspace_id == workspace
                )
                endpoint_ids = select(EndpointModel.id).where(
                    EndpointModel.workspace_id == workspace
                )
                delivery_ids = select(MessageDeliveryModel.id).where(
                    MessageDeliveryModel.endpoint_id.in_(endpoint_ids)
                )
                await cleanup.execute(
                    delete(AlertNotificationModel).where(
                        AlertNotificationModel.alert_rule_id.in_(rule_ids)
                    )
                )
                await cleanup.execute(
                    delete(AlertRuleModel).where(
                        AlertRuleModel.workspace_id == workspace
                    )
                )
                await cleanup.execute(
                    delete(DeliveryAttemptModel).where(
                        DeliveryAttemptModel.message_delivery_id.in_(delivery_ids)
                    )
                )
                await cleanup.execute(
                    delete(MessageDeliveryModel).where(
                        MessageDeliveryModel.endpoint_id.in_(endpoint_ids)
                    )
                )
                await cleanup.execute(
                    delete(WebhookMessageModel).where(
                        WebhookMessageModel.workspace_id == workspace
                    )
                )
                await cleanup.execute(
                    delete(EndpointModel).where(EndpointModel.workspace_id == workspace)
                )
                await cleanup.execute(
                    delete(WorkspaceModel).where(WorkspaceModel.id == workspace)
                )
                await cleanup.execute(delete(UserModel).where(UserModel.id == owner))

    async def test_fires_once_then_cooldown_suppresses(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id, _ = await _seed_workspace(db_session)
        endpoint_id = await _seed_endpoint(db_session, workspace_id)
        now = datetime.now(UTC)
        # Threshold counts distinct FAILING DELIVERIES, so seed 3 separate deliveries
        # each with a failed attempt in the window — retries of a single delivery would
        # count once and must not trip a multi-failure rule on their own.
        for i in range(3):  # threshold is 3
            delivery_id = await _seed_delivery(db_session, workspace_id, endpoint_id)
            await _seed_attempt(
                db_session,
                delivery_id,
                status=DeliveryStatus.FAILED,
                latency_ms=10,
                http_status_code=500,
                attempted_at=now - timedelta(minutes=i + 1),
                attempt_number=1,
            )

        rule = AlertRule(
            workspace_id=workspace_id,
            failure_threshold=3,
            window_minutes=60,
            channel=AlertChannel.EMAIL,
            destination=AlertDestination("ops@example.com", AlertChannel.EMAIL),
            endpoint_id=endpoint_id,
        )
        await SqlAlchemyAlertRuleRepository(db_session).save(rule)

        notifier = _RecordingNotifier()
        use_case = EvaluateAlertRules(
            rules=SqlAlchemyAlertRuleRepository(db_session),
            notifications=SqlAlchemyAlertNotificationRepository(db_session),
            deliveries=SqlAlchemyMessageDeliveryRepository(db_session),
            notifier=notifier,
            workspaces=SqlAlchemyWorkspaceRepository(db_session),
            cooldown_seconds=3600,
        )

        assert await use_case.evaluate() == 1  # fires
        assert await use_case.evaluate() == 0  # cooldown suppresses the re-fire
        assert len(notifier.calls) == 1

        notif_count = await db_session.scalar(
            select(func.count())
            .select_from(AlertNotificationModel)
            .where(AlertNotificationModel.alert_rule_id == rule.id)
        )
        assert notif_count == 1

    async def test_evaluate_rule_fires_then_cooldown(
        self, db_session: AsyncSession
    ) -> None:
        """The per-rule entry point the Beat task drives once per rule: fires, then the
        durable SENT row suppresses the re-fire within the cooldown (real SQL)."""
        workspace_id, _ = await _seed_workspace(db_session)
        rule = await _seed_fireable_rule(db_session, workspace_id, "ops@example.com")

        notifier = _RecordingNotifier()
        use_case = EvaluateAlertRules(
            rules=SqlAlchemyAlertRuleRepository(db_session),
            notifications=SqlAlchemyAlertNotificationRepository(db_session),
            deliveries=SqlAlchemyMessageDeliveryRepository(db_session),
            notifier=notifier,
            workspaces=SqlAlchemyWorkspaceRepository(db_session),
            cooldown_seconds=3600,
        )

        assert await use_case.evaluate_rule(rule.id) is True
        assert await use_case.evaluate_rule(rule.id) is False  # cooldown suppresses
        assert len(notifier.calls) == 1
        assert await _count_sent(db_session, rule.id) == 1

    async def test_per_rule_commit_isolates_a_later_failure(
        self, db_session: AsyncSession
    ) -> None:
        """Durability regression (Decision #13, faza4.md § In-depth H): committing the
        SENT row per rule means a later rule's transaction failure can't roll back an
        already-sent rule's cooldown row and re-send it next tick.

        Each rule's boundary is modeled with a SAVEPOINT here — the Beat task uses a real
        per-rule `session_scope`. Rule A commits; rule B is rolled back *after* its send
        (the send is irreversible, only the DB write is undone). A must then stay inside
        its cooldown and NOT re-fire on the next pass. Under the old single pass-wide
        transaction, B's failure would have rolled back A's SENT row too, re-sending A.
        """
        workspace_id, _ = await _seed_workspace(db_session)
        rule_a = await _seed_fireable_rule(db_session, workspace_id, "a@example.com")
        rule_b = await _seed_fireable_rule(db_session, workspace_id, "b@example.com")

        notifier = _RecordingNotifier()

        def _use_case() -> EvaluateAlertRules:
            return EvaluateAlertRules(
                rules=SqlAlchemyAlertRuleRepository(db_session),
                notifications=SqlAlchemyAlertNotificationRepository(db_session),
                deliveries=SqlAlchemyMessageDeliveryRepository(db_session),
                notifier=notifier,
                workspaces=SqlAlchemyWorkspaceRepository(db_session),
                cooldown_seconds=3600,
            )

        # Rule A's per-rule boundary commits → its SENT (cooldown) row is durable.
        sp_a = await db_session.begin_nested()
        assert await _use_case().evaluate_rule(rule_a.id) is True
        await sp_a.commit()

        # Rule B: the email is sent, then its per-rule commit FAILS → savepoint rolled
        # back, so B's SENT row never persists (exactly the bug's failure window).
        sp_b = await db_session.begin_nested()
        assert await _use_case().evaluate_rule(rule_b.id) is True
        await sp_b.rollback()

        # A's cooldown row survived B's failure; B's did not.
        assert await _count_sent(db_session, rule_a.id) == 1
        assert await _count_sent(db_session, rule_b.id) == 0

        # Next tick: A stays inside its (durable) cooldown and is NOT re-sent — the old
        # pass-wide transaction would have re-sent it; B legitimately re-sends.
        assert await _use_case().evaluate_rule(rule_a.id) is False
        assert await _use_case().evaluate_rule(rule_b.id) is True

        # A was notified exactly once across the whole sequence despite B's failure.
        assert [dest for dest, _ in notifier.calls].count("a@example.com") == 1


class TestReplayDeliveryIntegration:
    async def test_replay_clones_and_records_leaving_original_untouched(
        self, db_session: AsyncSession
    ) -> None:
        workspace_id, actor_id = await _seed_workspace(db_session)
        endpoint_id = await _seed_endpoint(db_session, workspace_id)
        original_id = await _seed_delivery(
            db_session, workspace_id, endpoint_id, status=DeliveryStatus.DEAD_LETTER
        )
        deliveries = SqlAlchemyMessageDeliveryRepository(db_session)
        original = await deliveries.get_by_id(original_id)
        assert original is not None
        original_message_id = original.webhook_message_id

        queue = _RecordingQueue()
        result = await ReplayDelivery(
            deliveries=deliveries,
            messages=SqlAlchemyWebhookMessageRepository(db_session),
            replays=SqlAlchemyReplayJobRepository(db_session),
            task_queue=queue,
        ).replay(workspace_id, actor_id, original_id)

        # New delivery exists, points at a NEW cloned message, same endpoint.
        new_delivery = await deliveries.get_by_id(result.new_delivery_id)
        assert new_delivery is not None
        assert new_delivery.endpoint_id == endpoint_id
        assert new_delivery.webhook_message_id != original_message_id
        assert new_delivery.status == DeliveryStatus.PENDING
        assert queue.enqueued == [result.new_delivery_id]

        # A replay_jobs row links original -> new.
        job = await SqlAlchemyReplayJobRepository(db_session).get_by_id(
            result.replay_job_id
        )
        assert job is not None
        assert (job.original_delivery_id, job.new_delivery_id) == (
            original_id,
            result.new_delivery_id,
        )

        # The original delivery is untouched (still dead_letter).
        untouched = await deliveries.get_by_id(original_id)
        assert untouched is not None
        assert untouched.status == DeliveryStatus.DEAD_LETTER

        # Exactly two message_deliveries rows exist for this workspace's endpoint.
        delivery_count = await db_session.scalar(
            select(func.count())
            .select_from(MessageDeliveryModel)
            .where(MessageDeliveryModel.endpoint_id == endpoint_id)
        )
        assert delivery_count == 2
        # And a fresh webhook_message was cloned (idempotency_key cleared).
        cloned = await db_session.scalar(
            select(WebhookMessageModel).where(
                WebhookMessageModel.id == new_delivery.webhook_message_id
            )
        )
        assert cloned is not None
        assert cloned.idempotency_key is None

        job_count = await db_session.scalar(
            select(func.count()).select_from(ReplayJobModel)
        )
        assert job_count == 1
