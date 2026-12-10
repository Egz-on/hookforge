"""Historical analytics with fixture timestamps; no acceptance records are edited."""

from datetime import UTC, datetime, timedelta

import pytest

from application.use_cases.aggregate_delivery_stats import AggregateDeliveryStats
from application.use_cases.analytics_use_cases import AnalyticsUseCases
from domain.entities.message_delivery import DeliveryStatus
from infrastructure.database.repositories import (
    SqlAlchemyDeliveryStatsRepository,
    SqlAlchemyEndpointRepository,
    SqlAlchemyMessageDeliveryRepository,
)
from test_phase4_repositories import (
    _seed_attempt,
    _seed_delivery,
    _seed_endpoint,
    _seed_workspace,
)

pytestmark = pytest.mark.integration


async def test_midnight_rollup_and_trailing_24h_partition(db_session, monkeypatch):
    import application.use_cases.analytics_use_cases as module

    now = datetime(2026, 6, 17, 0, 0, 0, tzinfo=UTC)

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return now.astimezone(tz) if tz else now.replace(tzinfo=None)

    monkeypatch.setattr(module, "datetime", Clock)
    workspace, _ = await _seed_workspace(db_session)
    endpoint = await _seed_endpoint(db_session, workspace)
    delivery = await _seed_delivery(db_session, workspace, endpoint)
    boundary = now - timedelta(days=1)
    for number, attempted_at in enumerate(
        [
            boundary - timedelta(microseconds=1),
            boundary,
            now - timedelta(microseconds=1),
            now,
        ],
        1,
    ):
        await _seed_attempt(
            db_session,
            delivery,
            status=DeliveryStatus.FAILED,
            latency_ms=50,
            http_status_code=500,
            attempted_at=attempted_at,
            attempt_number=number,
        )
    other, _ = await _seed_workspace(db_session)
    other_endpoint = await _seed_endpoint(db_session, other)
    other_delivery = await _seed_delivery(db_session, other, other_endpoint)
    await _seed_attempt(
        db_session,
        other_delivery,
        status=DeliveryStatus.FAILED,
        latency_ms=50,
        http_status_code=500,
        attempted_at=now,
    )
    stats = SqlAlchemyDeliveryStatsRepository(db_session)
    use_case = AnalyticsUseCases(
        stats,
        SqlAlchemyMessageDeliveryRepository(db_session),
        SqlAlchemyEndpointRepository(db_session),
    )
    # Before sealing yesterday, live data bridges the scheduler gap.
    await AggregateDeliveryStats(stats).aggregate((boundary - timedelta(days=1)).date())
    before = await use_case.overview(workspace)
    assert (before.total_events, before.failed_last_24h) == (4, 3)
    # Midnight is exclusive in yesterday's rollup and inclusive in today's live slice.
    await AggregateDeliveryStats(stats).aggregate(boundary.date())
    after = await use_case.overview(workspace)
    assert after == before
    assert (await use_case.endpoint(workspace, endpoint)).total_deliveries == 4
    assert (await use_case.overview(other)).total_events == 1
