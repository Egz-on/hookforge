"""The ``api_keys`` namespace — create, list, and revoke workspace API keys."""

from __future__ import annotations

from datetime import datetime

# `List` (not builtin `list`) in annotations: the `list` method shadows the builtin
# inside class-scoped annotations under future-annotations.
from typing import Any, List, Union

import httpx

from hookforge._transport import (
    _AsyncTransport,
    _Request,
    _Transport,
    datetime_param,
    path_param,
)
from hookforge.models import ApiKey, ApiKeyCreated


def _create_request(name: str, expires_at: Union[datetime, str, None]) -> _Request:
    body: dict[str, Any] = {"name": name}
    if expires_at is not None:
        body["expires_at"] = (
            datetime_param(expires_at, "expires_at")
            if isinstance(expires_at, datetime)
            else expires_at
        )
    return _Request("POST", "/api-keys", json=body)


def _parse_list(response: httpx.Response) -> List[ApiKey]:
    return [ApiKey.from_wire(item) for item in response.json()]


class ApiKeys:
    def __init__(self, transport: _Transport) -> None:
        self._t = transport

    def create(
        self, name: str, *, expires_at: Union[datetime, str, None] = None
    ) -> ApiKeyCreated:
        """Create an API key. ``raw_key`` is returned exactly once here."""
        response = self._t.send(_create_request(name, expires_at))
        return ApiKeyCreated.from_wire(response.json())

    def list(self) -> List[ApiKey]:
        return _parse_list(self._t.send(_Request("GET", "/api-keys")))

    def delete(self, api_key_id: str) -> None:
        self._t.send(_Request("DELETE", f"/api-keys/{path_param(api_key_id)}"))


class AsyncApiKeys:
    def __init__(self, transport: _AsyncTransport) -> None:
        self._t = transport

    async def create(
        self, name: str, *, expires_at: Union[datetime, str, None] = None
    ) -> ApiKeyCreated:
        """See :meth:`ApiKeys.create`."""
        response = await self._t.send(_create_request(name, expires_at))
        return ApiKeyCreated.from_wire(response.json())

    async def list(self) -> List[ApiKey]:
        return _parse_list(await self._t.send(_Request("GET", "/api-keys")))

    async def delete(self, api_key_id: str) -> None:
        await self._t.send(_Request("DELETE", f"/api-keys/{path_param(api_key_id)}"))
