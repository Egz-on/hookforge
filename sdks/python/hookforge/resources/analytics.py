"""The ``analytics`` namespace — workspace and per-endpoint delivery rollups."""

from __future__ import annotations

from hookforge._transport import _AsyncTransport, _Request, _Transport, path_param
from hookforge.models import AnalyticsOverview, EndpointAnalytics


class Analytics:
    def __init__(self, transport: _Transport) -> None:
        self._t = transport

    def overview(self) -> AnalyticsOverview:
        return AnalyticsOverview.from_wire(
            self._t.send(_Request("GET", "/analytics/overview")).json()
        )

    def endpoint(self, endpoint_id: str) -> EndpointAnalytics:
        return EndpointAnalytics.from_wire(
            self._t.send(
                _Request("GET", f"/analytics/endpoints/{path_param(endpoint_id)}")
            ).json()
        )


class AsyncAnalytics:
    def __init__(self, transport: _AsyncTransport) -> None:
        self._t = transport

    async def overview(self) -> AnalyticsOverview:
        response = await self._t.send(_Request("GET", "/analytics/overview"))
        return AnalyticsOverview.from_wire(response.json())

    async def endpoint(self, endpoint_id: str) -> EndpointAnalytics:
        response = await self._t.send(
            _Request("GET", f"/analytics/endpoints/{path_param(endpoint_id)}")
        )
        return EndpointAnalytics.from_wire(response.json())
