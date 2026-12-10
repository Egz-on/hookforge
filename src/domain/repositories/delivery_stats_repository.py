"""Repository for the delivery_stats_daily rollups.

`delivery_stats_daily` is a read model, not a rich aggregate — one sealed row per
(workspace, endpoint, stat_date). `DeliveryStatsRollup` is the domain-side carrier
for that row: a behavior-free, frozen data holder. It stays in the domain (rather
than reusing the application `DeliveryStatsView` DTO) so this repository interface
honors the dependency rule — the domain never imports the application layer.

The dashboard reads (`overview` / `by_endpoint`) do NOT return the per-day rows: a
workspace accumulates one row per endpoint per day forever, so returning the full
history would grow the payload — and the Python-side summation — linearly with
workspace age. They return a single pre-summed `DeliveryStatsAggregate` instead, so
the read transfers a constant handful of numbers however old the workspace is. The
AnalyticsUseCases merge that aggregate with the live last-24h window and shape the
application-facing DTOs (AnalyticsOverview / EndpointAnalytics) on top.
"""

from __future__ import annotations
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import date
from uuid import UUID


@dataclass(frozen=True)
class DeliveryStatsRollup:
    """One sealed daily rollup row, keyed by (workspace_id, endpoint_id, stat_date)."""

    workspace_id: UUID
    endpoint_id: UUID
    stat_date: date
    success_count: int
    failure_count: int
    p50_latency_ms: int | None
    p95_latency_ms: int | None


@dataclass(frozen=True)
class DeliveryStatsAggregate:
    """Sealed rollups folded over a whole workspace (or one endpoint), summed in SQL.

    Counts add across days; percentiles don't, so each p50/p95 is carried as a
    volume-weighted numerator (Σ percentile * weight) and denominator (Σ weight, where
    weight = success_count + failure_count), summed only over rows that actually
    recorded a percentile. AnalyticsUseCases folds the live window into these parts and
    divides once, so the single reported percentile stays a count-weighted blend of the
    sealed history and "today" — identical math to the old per-row blend, minus the
    full-history load. An empty workspace yields all-zero parts.
    """

    success_count: int
    failure_count: int
    p50_weighted_sum: int
    p50_weight: int
    p95_weighted_sum: int
    p95_weight: int


class DeliveryStatsRepository(ABC):
    @abstractmethod
    async def upsert_daily(self, rows: list[DeliveryStatsRollup]) -> None: ...

    @abstractmethod
    async def aggregate_for_date(
        self, stat_date: date
    ) -> list[DeliveryStatsRollup]: ...

    # Seals one day: computes per-(workspace, endpoint) counts + p50/p95 from the
    # source tables (message_deliveries / delivery_attempts) for `stat_date`. The
    # percentiles are computed in Postgres via percentile_cont — never pulled into
    # Python. The AggregateDeliveryStats Beat job feeds the result to `upsert_daily`.

    @abstractmethod
    async def overview(self, workspace_id: UUID) -> DeliveryStatsAggregate: ...

    @abstractmethod
    async def by_endpoint(
        self, workspace_id: UUID, endpoint_id: UUID
    ) -> DeliveryStatsAggregate: ...

    # Fold the sealed rollups for the whole workspace (`overview`) or one endpoint
    # (`by_endpoint`) into a single aggregate. The SUM and the percentile-weight
    # accumulation run in Postgres against the (workspace_id, ...) index — the read
    # never materializes the full delivery_stats_daily history in Python.

    @abstractmethod
    async def latest_stat_date(
        self, workspace_id: UUID, endpoint_id: UUID | None = None
    ) -> date | None: ...

    # MAX(stat_date) sealed for the workspace (or one endpoint), or None if nothing is
    # sealed yet. AnalyticsUseCases anchors the live window to the day AFTER this, so the
    # sealed rollups and the live scan partition time with no gap and no overlap — even
    # in the window before the daily Beat job has sealed yesterday (when a fixed
    # midnight-today boundary would drop all of yesterday from the merged totals).
