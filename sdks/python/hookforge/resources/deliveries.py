"""The ``deliveries`` namespace — list/get/attempts/replay.

``list`` auto-paginates; ``replay`` is a JWT-only capability that fails fast with
``AuthenticationRequiredError`` on an API-key client, before any network call
(faza5 § In-depth E).
"""

from __future__ import annotations

from datetime import datetime

# `List` (not builtin `list`) in annotations: a method named `list` on these classes
# shadows the builtin inside class-scoped annotations under future-annotations.
from typing import Any, AsyncIterator, Iterator, List, Optional, Union

import httpx

from hookforge._transport import _AsyncTransport, _Request, _Transport, path_param
from hookforge.errors import AuthenticationRequiredError
from hookforge.models import Delivery, DeliveryAttempt, ReplayResult
from hookforge.pagination import apaginate, paginate

# The durable statuses the list filter accepts. `failed` is never persisted, so
# passing it is a client-side error, not a 422 round-trip (faza5 route inventory).
_ALLOWED_STATUS = ("pending", "success", "dead_letter")

_Datetime = Union[datetime, str, None]

_REPLAY_REQUIRES_JWT = (
    "replay requires user (JWT) authentication, not an API key — construct the "
    "client with access_token=..."
)


def _list_request(
    endpoint_id: Optional[str],
    status: Optional[str],
    since: _Datetime,
    until: _Datetime,
    limit: int,
    offset: int,
) -> _Request:
    if status is not None and status not in _ALLOWED_STATUS:
        raise ValueError(
            f"invalid status {status!r}; must be one of {_ALLOWED_STATUS} "
            "('failed' is never persisted)"
        )
    params = {
        "endpoint_id": endpoint_id,
        "status": status,
        "since": since,
        "until": until,
        "limit": limit,
        "offset": offset,
    }
    return _Request("GET", "/deliveries", params=params)


def _parse_list(response: httpx.Response) -> List[Delivery]:
    return [Delivery.from_wire(item) for item in response.json()]


def _parse_attempts(response: httpx.Response) -> List[DeliveryAttempt]:
    return [DeliveryAttempt.from_wire(item) for item in response.json()]


class Deliveries:
    def __init__(self, transport: _Transport) -> None:
        self._t = transport

    def page(
        self,
        *,
        endpoint_id: Optional[str] = None,
        status: Optional[str] = None,
        since: _Datetime = None,
        until: _Datetime = None,
        limit: int = 50,
        offset: int = 0,
    ) -> List[Delivery]:
        """A single page of deliveries."""
        return _parse_list(
            self._t.send(
                _list_request(endpoint_id, status, since, until, limit, offset)
            )
        )

    def list(
        self,
        *,
        endpoint_id: Optional[str] = None,
        status: Optional[str] = None,
        since: _Datetime = None,
        until: _Datetime = None,
        limit: int = 50,
    ) -> Iterator[Delivery]:
        """Auto-paginating iterator over deliveries, newest first."""
        return paginate(
            lambda lim, off: self.page(
                endpoint_id=endpoint_id,
                status=status,
                since=since,
                until=until,
                limit=lim,
                offset=off,
            ),
            limit=limit,
        )

    def get(self, delivery_id: str) -> Delivery:
        did = path_param(delivery_id)
        return Delivery.from_wire(
            self._t.send(_Request("GET", f"/deliveries/{did}")).json()
        )

    def attempts(self, delivery_id: str) -> List[DeliveryAttempt]:
        did = path_param(delivery_id)
        return _parse_attempts(
            self._t.send(_Request("GET", f"/deliveries/{did}/attempts"))
        )

    def replay(self, delivery_id: str) -> ReplayResult:
        """Replay a failed delivery (clones the message). JWT-only."""
        if not self._t.is_user_auth:
            raise AuthenticationRequiredError(_REPLAY_REQUIRES_JWT)
        did = path_param(delivery_id)
        response = self._t.send(
            _Request("POST", f"/deliveries/{did}/replay", idempotent=False)
        )
        return ReplayResult.from_wire(response.json())


class AsyncDeliveries:
    def __init__(self, transport: _AsyncTransport) -> None:
        self._t = transport

    async def page(
        self,
        *,
        endpoint_id: Optional[str] = None,
        status: Optional[str] = None,
        since: _Datetime = None,
        until: _Datetime = None,
        limit: int = 50,
        offset: int = 0,
    ) -> List[Delivery]:
        """A single page of deliveries."""
        response = await self._t.send(
            _list_request(endpoint_id, status, since, until, limit, offset)
        )
        return _parse_list(response)

    def list(
        self,
        *,
        endpoint_id: Optional[str] = None,
        status: Optional[str] = None,
        since: _Datetime = None,
        until: _Datetime = None,
        limit: int = 50,
    ) -> AsyncIterator[Delivery]:
        """Auto-paginating async iterator over deliveries, newest first."""
        return apaginate(
            lambda lim, off: self.page(
                endpoint_id=endpoint_id,
                status=status,
                since=since,
                until=until,
                limit=lim,
                offset=off,
            ),
            limit=limit,
        )

    async def get(self, delivery_id: str) -> Delivery:
        did = path_param(delivery_id)
        response = await self._t.send(_Request("GET", f"/deliveries/{did}"))
        return Delivery.from_wire(response.json())

    async def attempts(self, delivery_id: str) -> List[DeliveryAttempt]:
        did = path_param(delivery_id)
        response = await self._t.send(_Request("GET", f"/deliveries/{did}/attempts"))
        return _parse_attempts(response)

    async def replay(self, delivery_id: str) -> ReplayResult:
        """Replay a failed delivery (clones the message). JWT-only."""
        if not self._t.is_user_auth:
            raise AuthenticationRequiredError(_REPLAY_REQUIRES_JWT)
        did = path_param(delivery_id)
        response = await self._t.send(
            _Request("POST", f"/deliveries/{did}/replay", idempotent=False)
        )
        return ReplayResult.from_wire(response.json())

    def stream(self) -> AsyncIterator[dict[str, Any]]:
        """Live delivery events over ``/ws/deliveries`` (JWT-only, opt-in extra).

        Requires ``pip install hookforge[realtime]`` and an access-token client.
        """
        from hookforge.realtime import stream_deliveries

        return stream_deliveries(self._t)
