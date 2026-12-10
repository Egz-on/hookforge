"""The ``endpoints`` namespace — CRUD over webhook endpoints."""

from __future__ import annotations

# `List` (not builtin `list`) in annotations: the `list` method shadows the builtin
# inside class-scoped annotations under future-annotations.
from typing import Any, Iterable, List, Optional

import httpx

from hookforge._transport import _AsyncTransport, _Request, _Transport, path_param
from hookforge.models import Endpoint, EndpointCreated


def _create_request(
    url: str, event_types: Iterable[str], secret: Optional[str]
) -> _Request:
    body: dict[str, Any] = {"url": url, "event_types": list(event_types)}
    if secret is not None:
        body["secret"] = secret
    return _Request("POST", "/endpoints", json=body)


def _update_request(
    endpoint_id: str,
    url: Optional[str],
    event_types: Optional[Iterable[str]],
    is_active: Optional[bool],
) -> _Request:
    body: dict[str, Any] = {}
    if url is not None:
        body["url"] = url
    if event_types is not None:
        body["event_types"] = list(event_types)
    if is_active is not None:
        body["is_active"] = is_active
    return _Request("PATCH", f"/endpoints/{path_param(endpoint_id)}", json=body)


def _parse_list(response: httpx.Response) -> List[Endpoint]:
    return [Endpoint.from_wire(item) for item in response.json()]


class Endpoints:
    def __init__(self, transport: _Transport) -> None:
        self._t = transport

    def create(
        self, url: str, event_types: Iterable[str], *, secret: Optional[str] = None
    ) -> EndpointCreated:
        """Register an endpoint. The signing ``secret`` is returned exactly once here;
        omit it to have the server generate one."""
        response = self._t.send(_create_request(url, event_types, secret))
        return EndpointCreated.from_wire(response.json())

    def list(self) -> List[Endpoint]:
        return _parse_list(self._t.send(_Request("GET", "/endpoints")))

    def get(self, endpoint_id: str) -> Endpoint:
        return Endpoint.from_wire(
            self._t.send(
                _Request("GET", f"/endpoints/{path_param(endpoint_id)}")
            ).json()
        )

    def update(
        self,
        endpoint_id: str,
        *,
        url: Optional[str] = None,
        event_types: Optional[Iterable[str]] = None,
        is_active: Optional[bool] = None,
    ) -> Endpoint:
        response = self._t.send(
            _update_request(endpoint_id, url, event_types, is_active)
        )
        return Endpoint.from_wire(response.json())

    def delete(self, endpoint_id: str) -> None:
        self._t.send(_Request("DELETE", f"/endpoints/{path_param(endpoint_id)}"))


class AsyncEndpoints:
    def __init__(self, transport: _AsyncTransport) -> None:
        self._t = transport

    async def create(
        self, url: str, event_types: Iterable[str], *, secret: Optional[str] = None
    ) -> EndpointCreated:
        """See :meth:`Endpoints.create`."""
        response = await self._t.send(_create_request(url, event_types, secret))
        return EndpointCreated.from_wire(response.json())

    async def list(self) -> List[Endpoint]:
        return _parse_list(await self._t.send(_Request("GET", "/endpoints")))

    async def get(self, endpoint_id: str) -> Endpoint:
        response = await self._t.send(
            _Request("GET", f"/endpoints/{path_param(endpoint_id)}")
        )
        return Endpoint.from_wire(response.json())

    async def update(
        self,
        endpoint_id: str,
        *,
        url: Optional[str] = None,
        event_types: Optional[Iterable[str]] = None,
        is_active: Optional[bool] = None,
    ) -> Endpoint:
        response = await self._t.send(
            _update_request(endpoint_id, url, event_types, is_active)
        )
        return Endpoint.from_wire(response.json())

    async def delete(self, endpoint_id: str) -> None:
        await self._t.send(_Request("DELETE", f"/endpoints/{path_param(endpoint_id)}"))
