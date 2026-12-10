"""The ``alerts`` namespace — CRUD over alert rules plus the notification ledger.

Rule CRUD lives on ``/alert-rules``; ``notifications()`` auto-paginates the
``/alert-notifications`` send/cooldown log.
"""

from __future__ import annotations

# `List` (not builtin `list`) in annotations: a method named `list` on these classes
# shadows the builtin inside class-scoped annotations under future-annotations.
from typing import Any, AsyncIterator, Iterator, List, Optional

import httpx

from hookforge._transport import _AsyncTransport, _Request, _Transport, path_param
from hookforge.models import AlertNotification, AlertRule
from hookforge.pagination import apaginate, paginate


def _create_request(
    failure_threshold: int,
    window_minutes: int,
    channel: str,
    destination: str,
    endpoint_id: Optional[str],
) -> _Request:
    body: dict[str, Any] = {
        "failure_threshold": failure_threshold,
        "window_minutes": window_minutes,
        "channel": channel,
        "destination": destination,
        "endpoint_id": endpoint_id,
    }
    return _Request("POST", "/alert-rules", json=body)


def _update_request(
    alert_rule_id: str,
    failure_threshold: Optional[int],
    window_minutes: Optional[int],
    channel: Optional[str],
    destination: Optional[str],
    is_active: Optional[bool],
) -> _Request:
    body: dict[str, Any] = {}
    if failure_threshold is not None:
        body["failure_threshold"] = failure_threshold
    if window_minutes is not None:
        body["window_minutes"] = window_minutes
    if channel is not None:
        body["channel"] = channel
    if destination is not None:
        body["destination"] = destination
    if is_active is not None:
        body["is_active"] = is_active
    return _Request("PATCH", f"/alert-rules/{path_param(alert_rule_id)}", json=body)


def _notifications_request(limit: int, offset: int) -> _Request:
    return _Request(
        "GET", "/alert-notifications", params={"limit": limit, "offset": offset}
    )


def _parse_rules(response: httpx.Response) -> List[AlertRule]:
    return [AlertRule.from_wire(item) for item in response.json()]


def _parse_notifications(response: httpx.Response) -> List[AlertNotification]:
    return [AlertNotification.from_wire(item) for item in response.json()]


class Alerts:
    def __init__(self, transport: _Transport) -> None:
        self._t = transport

    def create(
        self,
        *,
        failure_threshold: int,
        window_minutes: int,
        channel: str,
        destination: str,
        endpoint_id: Optional[str] = None,
    ) -> AlertRule:
        """Create an alert rule. ``endpoint_id=None`` applies it to every endpoint."""
        response = self._t.send(
            _create_request(
                failure_threshold, window_minutes, channel, destination, endpoint_id
            )
        )
        return AlertRule.from_wire(response.json())

    def list(self) -> List[AlertRule]:
        return _parse_rules(self._t.send(_Request("GET", "/alert-rules")))

    def get(self, alert_rule_id: str) -> AlertRule:
        return AlertRule.from_wire(
            self._t.send(
                _Request("GET", f"/alert-rules/{path_param(alert_rule_id)}")
            ).json()
        )

    def update(
        self,
        alert_rule_id: str,
        *,
        failure_threshold: Optional[int] = None,
        window_minutes: Optional[int] = None,
        channel: Optional[str] = None,
        destination: Optional[str] = None,
        is_active: Optional[bool] = None,
    ) -> AlertRule:
        response = self._t.send(
            _update_request(
                alert_rule_id,
                failure_threshold,
                window_minutes,
                channel,
                destination,
                is_active,
            )
        )
        return AlertRule.from_wire(response.json())

    def delete(self, alert_rule_id: str) -> None:
        self._t.send(_Request("DELETE", f"/alert-rules/{path_param(alert_rule_id)}"))

    def notifications_page(
        self, *, limit: int = 50, offset: int = 0
    ) -> List[AlertNotification]:
        """A single page of the notification ledger."""
        return _parse_notifications(self._t.send(_notifications_request(limit, offset)))

    def notifications(self, *, limit: int = 50) -> Iterator[AlertNotification]:
        """Auto-paginating iterator over the notification ledger."""
        return paginate(
            lambda lim, off: self.notifications_page(limit=lim, offset=off),
            limit=limit,
        )


class AsyncAlerts:
    def __init__(self, transport: _AsyncTransport) -> None:
        self._t = transport

    async def create(
        self,
        *,
        failure_threshold: int,
        window_minutes: int,
        channel: str,
        destination: str,
        endpoint_id: Optional[str] = None,
    ) -> AlertRule:
        """See :meth:`Alerts.create`."""
        response = await self._t.send(
            _create_request(
                failure_threshold, window_minutes, channel, destination, endpoint_id
            )
        )
        return AlertRule.from_wire(response.json())

    async def list(self) -> List[AlertRule]:
        return _parse_rules(await self._t.send(_Request("GET", "/alert-rules")))

    async def get(self, alert_rule_id: str) -> AlertRule:
        response = await self._t.send(
            _Request("GET", f"/alert-rules/{path_param(alert_rule_id)}")
        )
        return AlertRule.from_wire(response.json())

    async def update(
        self,
        alert_rule_id: str,
        *,
        failure_threshold: Optional[int] = None,
        window_minutes: Optional[int] = None,
        channel: Optional[str] = None,
        destination: Optional[str] = None,
        is_active: Optional[bool] = None,
    ) -> AlertRule:
        response = await self._t.send(
            _update_request(
                alert_rule_id,
                failure_threshold,
                window_minutes,
                channel,
                destination,
                is_active,
            )
        )
        return AlertRule.from_wire(response.json())

    async def delete(self, alert_rule_id: str) -> None:
        await self._t.send(
            _Request("DELETE", f"/alert-rules/{path_param(alert_rule_id)}")
        )

    async def notifications_page(
        self, *, limit: int = 50, offset: int = 0
    ) -> List[AlertNotification]:
        """A single page of the notification ledger."""
        response = await self._t.send(_notifications_request(limit, offset))
        return _parse_notifications(response)

    def notifications(self, *, limit: int = 50) -> AsyncIterator[AlertNotification]:
        """Auto-paginating async iterator over the notification ledger."""
        return apaginate(
            lambda lim, off: self.notifications_page(limit=lim, offset=off),
            limit=limit,
        )
