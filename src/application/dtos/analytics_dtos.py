"""DTOs for analytics and the live delivery stream (dataclasses — Pydantic stays in presentation).

`DeliveryStatusEvent` is the live-stream envelope the worker emits after each
delivery attempt; it is fanned out per workspace over Redis pub/sub and never
persisted (erd.md §5 "not in database"). `AnalyticsOverview` and `EndpointAnalytics`
are the merged read-models `AnalyticsUseCases` returns (sealed rollups blended with
the live window); the presentation layer maps them to Pydantic responses.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID


@dataclass(frozen=True, slots=True)
class DeliveryStatusEvent:
    """One delivery outcome, streamed live to a workspace's subscribers.

    `status` is the post-attempt outcome — one of ``success`` / ``failed`` /
    ``dead_letter`` (never ``pending``): a failed attempt that will be retried
    still streams ``failed``, and the final give-up streams ``dead_letter``.
    `error` is a short human-readable reason on failure, ``None`` on success.
    """

    delivery_id: UUID
    endpoint_id: UUID
    status: str
    latency_ms: int | None
    error: str | None = None


@dataclass(frozen=True, slots=True)
class AnalyticsOverview:
    """Workspace-wide delivery analytics: sealed daily rollups merged with the live
    window. `failed_last_24h` is the trailing-24h failure count (a live-only field)."""

    total_events: int
    success_rate: float
    p50_latency_ms: int | None
    p95_latency_ms: int | None
    failed_last_24h: int
    endpoints_active: int
    endpoints_disabled: int


@dataclass(frozen=True, slots=True)
class EndpointAnalytics:
    """Per-endpoint delivery analytics. `last_failure` is the most-recent terminal
    (dead-letter) failure, `None` if the endpoint never exhausted its retries;
    `failure_reasons` is a trailing-24h breakdown only (the rollup has no reasons)."""

    success_rate: float
    p50_latency_ms: int | None
    p95_latency_ms: int | None
    total_deliveries: int
    last_failure: datetime | None
    failure_reasons: dict[str, int]
