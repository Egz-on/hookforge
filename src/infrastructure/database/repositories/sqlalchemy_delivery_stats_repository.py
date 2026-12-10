"""SQLAlchemy implementation of `DeliveryStatsRepository`.

Rollups are attempt-based (see `_analytics_sql`): counts and percentiles come from
`delivery_attempts`, joined up to `webhook_messages` for the workspace scope.
`aggregate_for_date` seals one day; `upsert_daily` writes it idempotently (ON
CONFLICT on the natural key); `overview`/`by_endpoint` fold the sealed rows into a
single aggregate in SQL — the read never loads the full per-day history into Python.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID, uuid4

from sqlalchemy import BigInteger, case, cast, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from domain.entities.message_delivery import DeliveryStatus
from domain.repositories.delivery_stats_repository import (
    DeliveryStatsAggregate,
    DeliveryStatsRepository,
    DeliveryStatsRollup,
)
from infrastructure.database.models import (
    DeliveryAttemptModel,
    DeliveryStatsDailyModel,
    MessageDeliveryModel,
    WebhookMessageModel,
)
from infrastructure.database.repositories._analytics_sql import (
    success_latency,
    to_int,
)


class SqlAlchemyDeliveryStatsRepository(DeliveryStatsRepository):
    """Reads/writes the delivery_stats_daily rollups. Never commits — the boundary does."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def upsert_daily(self, rows: list[DeliveryStatsRollup]) -> None:
        if not rows:
            return
        values = [
            {
                "id": uuid4(),  # app-generated; kept on the existing row on conflict
                "workspace_id": r.workspace_id,
                "endpoint_id": r.endpoint_id,
                "stat_date": r.stat_date,
                "success_count": r.success_count,
                "failure_count": r.failure_count,
                "p50_latency_ms": r.p50_latency_ms,
                "p95_latency_ms": r.p95_latency_ms,
            }
            for r in rows
        ]
        stmt = pg_insert(DeliveryStatsDailyModel).values(values)
        stmt = stmt.on_conflict_do_update(
            constraint="uq_delivery_stats_daily_ws_endpoint_date",
            set_={
                "success_count": stmt.excluded.success_count,
                "failure_count": stmt.excluded.failure_count,
                "p50_latency_ms": stmt.excluded.p50_latency_ms,
                "p95_latency_ms": stmt.excluded.p95_latency_ms,
            },
        )
        await self._session.execute(stmt)
        await self._session.flush()

    async def aggregate_for_date(self, stat_date: date) -> list[DeliveryStatsRollup]:
        day_start = datetime.combine(stat_date, time.min, tzinfo=UTC)
        day_end = day_start + timedelta(days=1)
        stmt = (
            select(
                WebhookMessageModel.workspace_id.label("workspace_id"),
                MessageDeliveryModel.endpoint_id.label("endpoint_id"),
                func.count()
                .filter(DeliveryAttemptModel.status == DeliveryStatus.SUCCESS.value)
                .label("success_count"),
                func.count()
                .filter(DeliveryAttemptModel.status == DeliveryStatus.FAILED.value)
                .label("failure_count"),
                # Success-only latency percentiles (see success_latency): failed
                # attempts carry a latency too, and mixing them in skews the sealed
                # p50/p95 toward the timeout ceiling. Kept identical to the live read.
                func.percentile_cont(0.5).within_group(success_latency()).label("p50"),
                func.percentile_cont(0.95).within_group(success_latency()).label("p95"),
            )
            .select_from(DeliveryAttemptModel)
            .join(
                MessageDeliveryModel,
                DeliveryAttemptModel.message_delivery_id == MessageDeliveryModel.id,
            )
            .join(
                WebhookMessageModel,
                MessageDeliveryModel.webhook_message_id == WebhookMessageModel.id,
            )
            .where(
                DeliveryAttemptModel.attempted_at >= day_start,
                DeliveryAttemptModel.attempted_at < day_end,
            )
            .group_by(
                WebhookMessageModel.workspace_id, MessageDeliveryModel.endpoint_id
            )
        )
        result = await self._session.execute(stmt)
        return [
            DeliveryStatsRollup(
                workspace_id=row.workspace_id,
                endpoint_id=row.endpoint_id,
                stat_date=stat_date,
                success_count=row.success_count,
                failure_count=row.failure_count,
                p50_latency_ms=to_int(row.p50),
                p95_latency_ms=to_int(row.p95),
            )
            for row in result
        ]

    async def latest_stat_date(
        self, workspace_id: UUID, endpoint_id: UUID | None = None
    ) -> date | None:
        # MAX(stat_date) over the (workspace_id[, endpoint_id]) index — a single-row
        # probe used to anchor the live window at the day after the newest sealed day.
        stmt = select(func.max(DeliveryStatsDailyModel.stat_date)).where(
            DeliveryStatsDailyModel.workspace_id == workspace_id
        )
        if endpoint_id is not None:
            stmt = stmt.where(DeliveryStatsDailyModel.endpoint_id == endpoint_id)
        return await self._session.scalar(stmt)

    async def overview(self, workspace_id: UUID) -> DeliveryStatsAggregate:
        return await self._aggregate(
            DeliveryStatsDailyModel.workspace_id == workspace_id
        )

    async def by_endpoint(
        self, workspace_id: UUID, endpoint_id: UUID
    ) -> DeliveryStatsAggregate:
        return await self._aggregate(
            DeliveryStatsDailyModel.workspace_id == workspace_id,
            DeliveryStatsDailyModel.endpoint_id == endpoint_id,
        )

    async def _aggregate(
        self, *conditions: ColumnElement[bool]
    ) -> DeliveryStatsAggregate:
        # Fold every sealed day matching `conditions` into one row in Postgres, so the
        # dashboard reads a constant handful of numbers however old the workspace is
        # (vs. one transferred/ORM-mapped row per endpoint per day). Counts SUM
        # directly; percentiles aren't additive, so each carries a volume-weighted
        # numerator (Σ p * weight) and denominator (Σ weight) — restricted to rows that
        # recorded a percentile (weight = success + failure). The single blend with the
        # live window, and the one division, happen in AnalyticsUseCases; keeping the
        # parts un-divided here preserves the old per-row blend exactly. With no
        # GROUP BY the aggregate always yields exactly one row, all zeros when empty.
        model = DeliveryStatsDailyModel
        weight = model.success_count + model.failure_count
        # Cast latency to bigint BEFORE the per-row product: p50/p95 (int4) * a day's
        # attempt count (int4) can exceed int4 max (~2.15e9) on a high-volume day, and
        # Postgres raises "integer out of range" on int4*int4 per row — before sum()
        # would widen it. The denominators (sum of int4 weight) promote to bigint on
        # their own, so only the numerator product needs the cast.
        p50_ms = cast(model.p50_latency_ms, BigInteger)
        p95_ms = cast(model.p95_latency_ms, BigInteger)
        p50_present = model.p50_latency_ms.isnot(None)
        p95_present = model.p95_latency_ms.isnot(None)
        stmt = select(
            func.coalesce(func.sum(model.success_count), 0),
            func.coalesce(func.sum(model.failure_count), 0),
            func.coalesce(
                func.sum(case((p50_present, p50_ms * weight), else_=0)),
                0,
            ),
            func.coalesce(func.sum(case((p50_present, weight), else_=0)), 0),
            func.coalesce(
                func.sum(case((p95_present, p95_ms * weight), else_=0)),
                0,
            ),
            func.coalesce(func.sum(case((p95_present, weight), else_=0)), 0),
        ).where(*conditions)
        row = (await self._session.execute(stmt)).one()
        return DeliveryStatsAggregate(
            success_count=int(row[0]),
            failure_count=int(row[1]),
            p50_weighted_sum=int(row[2]),
            p50_weight=int(row[3]),
            p95_weighted_sum=int(row[4]),
            p95_weight=int(row[5]),
        )
