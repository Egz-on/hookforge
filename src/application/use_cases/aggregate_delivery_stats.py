"""AggregateDeliveryStats — seal one day into delivery_stats_daily (Celery Beat, daily).

Thin orchestrator: the heavy lifting (GROUP BY counts + percentile_cont over the day's
attempts, per (workspace, endpoint)) runs in Postgres inside `aggregate_for_date`; this
use case just feeds the sealed rows to `upsert_daily`. A day is sealed only once it is
complete, so a rollup row is never a partial-day value a later run must correct.
"""

from __future__ import annotations

from datetime import date

from domain.repositories.delivery_stats_repository import DeliveryStatsRepository


class AggregateDeliveryStats:
    def __init__(self, stats: DeliveryStatsRepository) -> None:
        self._stats = stats

    async def aggregate(self, stat_date: date) -> int:
        """Compute and upsert the rollups for `stat_date`; returns the row count."""
        rows = await self._stats.aggregate_for_date(stat_date)
        await self._stats.upsert_daily(rows)
        return len(rows)
