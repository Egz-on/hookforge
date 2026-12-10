"""Unit tests for AggregateDeliveryStats orchestration (fake stats repo).

The percentile math itself runs in Postgres (percentile_cont) and is verified in the
integration suite; here we assert the use case seals whatever the source query returns.
"""

from __future__ import annotations

from datetime import date
from uuid import uuid4

from domain.repositories.delivery_stats_repository import DeliveryStatsRollup


def _rollup(ws, ep) -> DeliveryStatsRollup:
    return DeliveryStatsRollup(
        workspace_id=ws,
        endpoint_id=ep,
        stat_date=date(2026, 6, 1),
        success_count=10,
        failure_count=2,
        p50_latency_ms=100,
        p95_latency_ms=200,
    )


class TestAggregate:
    async def test_upserts_computed_rows_and_returns_count(
        self, aggregate_delivery_stats, stats_repo
    ) -> None:
        ws = uuid4()
        rows = [_rollup(ws, uuid4()), _rollup(ws, uuid4())]
        stats_repo.aggregate_rows = rows

        count = await aggregate_delivery_stats.aggregate(date(2026, 6, 1))

        assert count == 2
        assert stats_repo.upserted == rows

    async def test_no_activity_upserts_nothing(
        self, aggregate_delivery_stats, stats_repo
    ) -> None:
        stats_repo.aggregate_rows = []
        count = await aggregate_delivery_stats.aggregate(date(2026, 6, 1))
        assert count == 0
        assert stats_repo.upserted == []
