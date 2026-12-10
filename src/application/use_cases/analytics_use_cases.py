"""AnalyticsUseCases — overview and per-endpoint reads.

Each read merges two sources so the dashboard never scans full history: the sealed
daily rollups, pre-summed in SQL into a single DeliveryStatsAggregate, plus the live
"today" window (from midnight UTC) computed from the delivery tables. The live window
begins exactly where the newest sealed day ends, so the two sources never overlap.
Volume and success rate add across both; a single reported p50/p95 is a volume-weighted
blend of the sealed percentile parts and the live window (exact percentiles aren't
additive, so a count-weighted average is the honest single number).
"""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
from uuid import UUID

from application.dtos.analytics_dtos import AnalyticsOverview, EndpointAnalytics
from domain.exceptions.domain_exceptions import EndpointNotFoundError
from domain.repositories.delivery_stats_repository import DeliveryStatsRepository
from domain.repositories.endpoint_repository import EndpointRepository
from domain.repositories.message_delivery_repository import (
    LiveDeliveryStats,
    MessageDeliveryRepository,
)

# Live-window floor when a workspace has no sealed rollups yet: the live scan then
# covers all history (a brand-new workspace has little data to scan).
_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


def _success_rate(success: int, failure: int) -> float:
    total = success + failure
    if total == 0:
        return 0.0
    return round(success / total * 100, 1)


def _blend_with_live(
    sealed_sum: int, sealed_weight: int, live_p: int | None, live_weight: int
) -> int | None:
    """Volume-weighted blend of the pre-summed sealed percentile with the live window.

    `sealed_sum`/`sealed_weight` are Σ(p * weight) / Σ(weight) already accumulated in
    SQL over the sealed rollups; the live window adds one (value, weight) sample. Nones
    and zero weights drop out, exactly as they did per-row. The single division happens
    here, so the result rounds like one blended average — merging percentiles is only
    ever an approximation, weighted by each source's sample count. None when nothing
    measurable contributes.
    """
    total_sum = sealed_sum
    total_weight = sealed_weight
    if live_p is not None and live_weight > 0:
        total_sum += live_p * live_weight
        total_weight += live_weight
    if total_weight == 0:
        return None
    return round(total_sum / total_weight)


def _live_weight(live: LiveDeliveryStats) -> int:
    return live.success_count + live.failure_count


class AnalyticsUseCases:
    def __init__(
        self,
        stats: DeliveryStatsRepository,
        deliveries: MessageDeliveryRepository,
        endpoints: EndpointRepository,
    ) -> None:
        self._stats = stats
        self._deliveries = deliveries
        self._endpoints = endpoints

    async def _merge_since(
        self, workspace_id: UUID, endpoint_id: UUID | None = None
    ) -> datetime:
        # The live window for the sealed+live MERGE must begin exactly where the newest
        # sealed day ends, so the two sources partition time with no gap and no overlap.
        # Anchoring to the day AFTER the latest sealed stat_date — rather than a fixed
        # midnight-today — keeps that true even in the window before the daily Beat job
        # has sealed yesterday: there the newest sealed day is still day-before-yesterday,
        # so the live window correctly extends back over the not-yet-sealed yesterday
        # instead of dropping it from the merged totals (and thus making failed_last_24h
        # exceed total_events). No sealed rows yet -> live covers all history.
        latest = await self._stats.latest_stat_date(workspace_id, endpoint_id)
        if latest is None:
            return _EPOCH
        return datetime.combine(latest + timedelta(days=1), time.min, tzinfo=UTC)

    def _last_24h_start(self) -> datetime:
        # The trailing-24h window for the live-only fields (failed_last_24h,
        # failure_reasons): the true "last 24h" the API documents. Because the merge
        # window above is gap-free (covers everything after the last sealed day), this
        # 24h slice is always a subset of the merged totals — so failed_last_24h can
        # never exceed the payload's total failures.
        return datetime.now(UTC) - timedelta(hours=24)

    async def overview(self, workspace_id: UUID) -> AnalyticsOverview:
        since = await self._merge_since(workspace_id)
        sealed = await self._stats.overview(workspace_id)
        live = await self._deliveries.live_stats(workspace_id, None, since)
        endpoints = await self._endpoints.get_by_workspace_id(workspace_id)

        success = sealed.success_count + live.success_count
        failure = sealed.failure_count + live.failure_count

        live_weight = _live_weight(live)
        p50 = _blend_with_live(
            sealed.p50_weighted_sum, sealed.p50_weight, live.p50_latency_ms, live_weight
        )
        p95 = _blend_with_live(
            sealed.p95_weighted_sum, sealed.p95_weight, live.p95_latency_ms, live_weight
        )

        # failed_last_24h is a trailing-24h figure over a WIDER window than the
        # midnight-anchored `live` slice above, so it is counted separately (that slice
        # starts at midnight only to avoid double-counting the newest sealed day).
        last_24h_failures = (
            await self._deliveries.live_stats(
                workspace_id, None, self._last_24h_start()
            )
        ).failure_count

        return AnalyticsOverview(
            total_events=success + failure,
            success_rate=_success_rate(success, failure),
            p50_latency_ms=p50,
            p95_latency_ms=p95,
            failed_last_24h=last_24h_failures,
            endpoints_active=sum(1 for e in endpoints if e.is_active),
            endpoints_disabled=sum(1 for e in endpoints if not e.is_active),
        )

    async def endpoint(
        self, workspace_id: UUID, endpoint_id: UUID
    ) -> EndpointAnalytics:
        # Ownership check first: "not yours" reads as "not found" (anti-enumeration).
        endpoint = await self._endpoints.get_by_id(endpoint_id)
        if endpoint is None or endpoint.workspace_id != workspace_id:
            raise EndpointNotFoundError()

        since = await self._merge_since(workspace_id, endpoint_id)
        sealed = await self._stats.by_endpoint(workspace_id, endpoint_id)
        live = await self._deliveries.live_stats(workspace_id, endpoint_id, since)
        last_failure = await self._deliveries.last_failure_at(workspace_id, endpoint_id)

        success = sealed.success_count + live.success_count
        failure = sealed.failure_count + live.failure_count

        live_weight = _live_weight(live)
        p50 = _blend_with_live(
            sealed.p50_weighted_sum, sealed.p50_weight, live.p50_latency_ms, live_weight
        )
        p95 = _blend_with_live(
            sealed.p95_weighted_sum, sealed.p95_weight, live.p95_latency_ms, live_weight
        )

        # failure_reasons is a trailing-24h breakdown (see the field doc), the same
        # widening as overview's failed_last_24h — over the true last-24h window, not
        # the midnight-anchored merge window used for the blended latency/rate fields.
        last_24h = await self._deliveries.live_stats(
            workspace_id, endpoint_id, self._last_24h_start()
        )

        return EndpointAnalytics(
            success_rate=_success_rate(success, failure),
            p50_latency_ms=p50,
            p95_latency_ms=p95,
            total_deliveries=success + failure,
            last_failure=last_failure,
            failure_reasons=dict(last_24h.failure_reasons),  # trailing-24h slice only
        )
