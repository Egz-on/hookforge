"""Analytics router — workspace-scoped overview and per-endpoint metrics (read-only).

Every query filters by the caller's workspace; a foreign/missing endpoint id reads as
404 (anti-enumeration), translated from EndpointNotFoundError by the central handlers.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends

from application.dtos.analytics_dtos import AnalyticsOverview, EndpointAnalytics
from application.dtos.auth_dtos import AuthContext
from application.use_cases.analytics_use_cases import AnalyticsUseCases
from presentation.api.v1.schemas.analytics_schemas import (
    AnalyticsOverviewResponse,
    EndpointAnalyticsResponse,
)
from presentation.api.v1.schemas.common import ErrorResponse
from presentation.dependencies.auth import get_current_workspace
from presentation.dependencies.providers import get_analytics_use_cases

router = APIRouter(prefix="/analytics", tags=["analytics"])

# Shared error bodies use the uniform {detail, code} shape.
_NOT_FOUND: dict[int | str, dict[str, Any]] = {
    404: {"model": ErrorResponse, "description": "Endpoint not found"}
}


def _overview_response(o: AnalyticsOverview) -> AnalyticsOverviewResponse:
    return AnalyticsOverviewResponse(
        total_events=o.total_events,
        success_rate=o.success_rate,
        p50_latency_ms=o.p50_latency_ms,
        p95_latency_ms=o.p95_latency_ms,
        failed_last_24h=o.failed_last_24h,
        endpoints_active=o.endpoints_active,
        endpoints_disabled=o.endpoints_disabled,
    )


def _endpoint_response(e: EndpointAnalytics) -> EndpointAnalyticsResponse:
    return EndpointAnalyticsResponse(
        success_rate=e.success_rate,
        p50_latency_ms=e.p50_latency_ms,
        p95_latency_ms=e.p95_latency_ms,
        total_deliveries=e.total_deliveries,
        last_failure=e.last_failure,
        failure_reasons=e.failure_reasons,
    )


@router.get(
    "/overview",
    response_model=AnalyticsOverviewResponse,
    summary="Workspace delivery overview",
    description="Sealed daily rollups merged with the live last-24h window: volume, "
    "success rate, p50/p95 latency, failures in the last 24h, and endpoint counts.",
)
async def analytics_overview(
    context: AuthContext = Depends(get_current_workspace),
    analytics: AnalyticsUseCases = Depends(get_analytics_use_cases),
) -> AnalyticsOverviewResponse:
    return _overview_response(await analytics.overview(context.workspace_id))


@router.get(
    "/endpoints/{endpoint_id}",
    response_model=EndpointAnalyticsResponse,
    responses=_NOT_FOUND,
    summary="Per-endpoint delivery metrics",
    description="Success rate, p50/p95 latency, total deliveries, most-recent-ever "
    "failure, and a last-24h failure-reason breakdown for one endpoint. A foreign or "
    "unknown endpoint id returns 404 (anti-enumeration).",
)
async def endpoint_analytics(
    endpoint_id: UUID,
    context: AuthContext = Depends(get_current_workspace),
    analytics: AnalyticsUseCases = Depends(get_analytics_use_cases),
) -> EndpointAnalyticsResponse:
    return _endpoint_response(
        await analytics.endpoint(context.workspace_id, endpoint_id)
    )
