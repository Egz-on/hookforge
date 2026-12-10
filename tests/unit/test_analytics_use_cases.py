"""Unit tests for AnalyticsUseCases: merging sealed rollups + the live 24h window."""

from __future__ import annotations

from datetime import UTC, date, datetime
from uuid import uuid4

import pytest

from domain.entities.endpoint import Endpoint, EndpointURL, EventType
from domain.exceptions.domain_exceptions import EndpointNotFoundError
from domain.repositories.delivery_stats_repository import DeliveryStatsRollup
from domain.repositories.message_delivery_repository import LiveDeliveryStats


def _endpoint(workspace_id, *, active: bool = True) -> Endpoint:
    endpoint = Endpoint(
        workspace_id=workspace_id,
        url=EndpointURL("https://example.com/hook"),
        secret="whsec_x",
        event_types=[EventType("user.created")],
    )
    if not active:
        endpoint.deactivate()
    return endpoint


class TestOverview:
    async def test_merges_sealed_and_live_counts_and_endpoints(
        self, analytics_use_cases, stats_repo, delivery_repo, endpoint_repo
    ) -> None:
        ws, ep = uuid4(), uuid4()
        stats_repo.overview_rows = [
            DeliveryStatsRollup(
                workspace_id=ws,
                endpoint_id=ep,
                stat_date=date(2026, 6, 1),
                success_count=90,
                failure_count=10,
                p50_latency_ms=100,
                p95_latency_ms=200,
            )
        ]
        delivery_repo.live_stats_result = LiveDeliveryStats(
            success_count=8, failure_count=2, p50_latency_ms=120, p95_latency_ms=240
        )
        await endpoint_repo.save(_endpoint(ws))
        await endpoint_repo.save(_endpoint(ws))
        await endpoint_repo.save(_endpoint(ws, active=False))

        overview = await analytics_use_cases.overview(ws)

        assert overview.total_events == 110  # (90+10) sealed + (8+2) live
        assert overview.success_rate == 89.1  # 98 / 110
        assert overview.failed_last_24h == 2
        assert overview.endpoints_active == 2
        assert overview.endpoints_disabled == 1
        # Volume-weighted blend: (100*100 + 120*10)/110 = 101.8 -> 102
        assert overview.p50_latency_ms == 102
        assert overview.p95_latency_ms == 204  # (200*100 + 240*10)/110 = 203.6 -> 204

    async def test_empty_workspace_reports_zeroes(self, analytics_use_cases) -> None:
        overview = await analytics_use_cases.overview(uuid4())
        assert overview.total_events == 0
        assert overview.success_rate == 0.0
        assert overview.p50_latency_ms is None
        assert overview.endpoints_active == 0

    async def test_failed_last_24h_uses_trailing_window_distinct_from_merge(
        self, analytics_use_cases, stats_repo, delivery_repo, endpoint_repo
    ) -> None:
        # The merged totals use the gap-free merge window (anchored to the day AFTER the
        # last sealed stat_date); failed_last_24h uses the independent trailing-24h
        # window. They are two distinct live_stats calls, so seeding different results
        # per call proves total_events comes from the merge window and failed_last_24h
        # from the 24h window — a regression collapsing them would fail here.
        ws, ep = uuid4(), uuid4()
        stats_repo.overview_rows = [
            DeliveryStatsRollup(
                workspace_id=ws,
                endpoint_id=ep,
                stat_date=date(2026, 6, 1),
                success_count=0,
                failure_count=0,
                p50_latency_ms=None,
                p95_latency_ms=None,
            )
        ]
        merge = LiveDeliveryStats(
            success_count=10, failure_count=1, p50_latency_ms=None, p95_latency_ms=None
        )
        last_24h = LiveDeliveryStats(
            success_count=0, failure_count=7, p50_latency_ms=None, p95_latency_ms=None
        )
        delivery_repo.live_stats_sequence = [merge, last_24h]
        await endpoint_repo.save(_endpoint(ws))

        overview = await analytics_use_cases.overview(ws)

        # total failures come from the merge window (1), NOT the 24h window (7).
        assert overview.total_events == 11
        # failed_last_24h comes from the trailing-24h window (7).
        assert overview.failed_last_24h == 7
        # Two calls: [0] merge window = day after the last sealed day (2026-06-02),
        # [1] trailing 24h (recent, strictly after the ancient merge anchor here).
        assert len(delivery_repo.live_stats_calls) == 2
        assert delivery_repo.live_stats_calls[0] == datetime(2026, 6, 2, tzinfo=UTC)
        assert delivery_repo.live_stats_calls[1] > delivery_repo.live_stats_calls[0]


class TestEndpoint:
    async def test_merges_and_carries_reasons_and_last_failure(
        self, analytics_use_cases, stats_repo, delivery_repo, endpoint_repo
    ) -> None:
        ws = uuid4()
        endpoint = _endpoint(ws)
        await endpoint_repo.save(endpoint)
        stats_repo.by_endpoint_rows = [
            DeliveryStatsRollup(
                workspace_id=ws,
                endpoint_id=endpoint.id,
                stat_date=date(2026, 6, 1),
                success_count=40,
                failure_count=10,
                p50_latency_ms=300,
                p95_latency_ms=700,
            )
        ]
        last_fail = datetime(2026, 6, 15, 14, 32, tzinfo=UTC)
        delivery_repo.live_stats_result = LiveDeliveryStats(
            success_count=5,
            failure_count=5,
            p50_latency_ms=310,
            p95_latency_ms=720,
            failure_reasons={"timeout": 3, "5xx": 2},
        )
        delivery_repo.last_failure_result = last_fail

        result = await analytics_use_cases.endpoint(ws, endpoint.id)

        assert result.total_deliveries == 60  # (40+10) + (5+5)
        assert result.success_rate == 75.0  # 45 / 60
        assert result.last_failure == last_fail
        assert result.failure_reasons == {"timeout": 3, "5xx": 2}

    async def test_failure_reasons_use_trailing_24h_window(
        self, analytics_use_cases, stats_repo, delivery_repo, endpoint_repo
    ) -> None:
        # Same distinction as overview: total_deliveries from the merge window,
        # failure_reasons from the trailing-24h window.
        ws = uuid4()
        endpoint = _endpoint(ws)
        await endpoint_repo.save(endpoint)
        stats_repo.by_endpoint_rows = [
            DeliveryStatsRollup(
                workspace_id=ws,
                endpoint_id=endpoint.id,
                stat_date=date(2026, 6, 1),
                success_count=0,
                failure_count=0,
                p50_latency_ms=None,
                p95_latency_ms=None,
            )
        ]
        merge = LiveDeliveryStats(
            success_count=3,
            failure_count=1,
            p50_latency_ms=None,
            p95_latency_ms=None,
            failure_reasons={"5xx": 1},
        )
        last_24h = LiveDeliveryStats(
            success_count=0,
            failure_count=9,
            p50_latency_ms=None,
            p95_latency_ms=None,
            failure_reasons={"timeout": 9},
        )
        delivery_repo.live_stats_sequence = [merge, last_24h]

        result = await analytics_use_cases.endpoint(ws, endpoint.id)

        assert result.total_deliveries == 4  # merge window (3 + 1)
        assert result.failure_reasons == {"timeout": 9}  # trailing-24h window
        # [0] merge anchor = day after last sealed (2026-06-02); [1] trailing 24h
        # (recent) — strictly later, which pins failure_reasons to the 24h WINDOW and
        # not merely to call order (a regression passing the wrong `since` would fail).
        assert len(delivery_repo.live_stats_calls) == 2
        assert delivery_repo.live_stats_calls[0] == datetime(2026, 6, 2, tzinfo=UTC)
        assert delivery_repo.live_stats_calls[1] > delivery_repo.live_stats_calls[0]

    async def test_missing_endpoint_is_not_found(self, analytics_use_cases) -> None:
        with pytest.raises(EndpointNotFoundError):
            await analytics_use_cases.endpoint(uuid4(), uuid4())

    async def test_foreign_endpoint_is_not_found(
        self, analytics_use_cases, endpoint_repo
    ) -> None:
        endpoint = _endpoint(uuid4())
        await endpoint_repo.save(endpoint)
        with pytest.raises(EndpointNotFoundError):
            await analytics_use_cases.endpoint(uuid4(), endpoint.id)
