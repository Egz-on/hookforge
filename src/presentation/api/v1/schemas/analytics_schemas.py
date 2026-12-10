"""Response schemas for the analytics router (read-only)."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel


class AnalyticsOverviewResponse(BaseModel):
    total_events: int
    success_rate: float
    p50_latency_ms: int | None
    p95_latency_ms: int | None
    failed_last_24h: int
    endpoints_active: int
    endpoints_disabled: int


class EndpointAnalyticsResponse(BaseModel):
    success_rate: float
    p50_latency_ms: int | None
    p95_latency_ms: int | None
    total_deliveries: int
    last_failure: datetime | None  # most-recent-ever; null if the endpoint never failed
    failure_reasons: dict[
        str, int
    ]  # last-24h slice only (rollup has no reason columns)
