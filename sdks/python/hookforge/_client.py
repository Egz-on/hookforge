"""The public clients: ``Hookforge`` (sync) and ``AsyncHookforge`` (async).

Both share the resource + model layer over a single transport core; the async client
additionally exposes ``deliveries.stream()`` (JWT-gated realtime).

``base_url`` defaults to ``http://localhost:8000`` — the documented local address for a
self-hosted Hookforge. Point it at your deployment in production
(``base_url="https://hooks.yourcompany.com"``); TLS is always verified.
"""

from __future__ import annotations

from typing import Optional, Type

import httpx

from hookforge._transport import _AsyncTransport, _Transport
from hookforge.resources.alerts import Alerts, AsyncAlerts
from hookforge.resources.analytics import Analytics, AsyncAnalytics
from hookforge.resources.api_keys import ApiKeys, AsyncApiKeys
from hookforge.resources.auth import AsyncAuth, Auth
from hookforge.resources.deliveries import AsyncDeliveries, Deliveries
from hookforge.resources.endpoints import AsyncEndpoints, Endpoints
from hookforge.resources.events import AsyncEvents, Events
from hookforge.webhooks import Webhook

DEFAULT_BASE_URL = "http://localhost:8000"


def _resolve_credentials(api_key: Optional[str], access_token: Optional[str]) -> None:
    if api_key is not None and access_token is not None:
        raise ValueError("provide either api_key or access_token, not both")


class Hookforge:
    """Synchronous Hookforge client.

    Authenticate with an ``api_key`` (machine integrations) or an ``access_token``
    (JWT — the only mode that unlocks ``deliveries.replay``). Usable as a context
    manager, which closes the HTTP connection pool it created; an injected
    ``http_client`` is left open for its owner to close.
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        access_token: Optional[str] = None,
        workspace_id: Optional[str] = None,
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = 30.0,
        max_retries: int = 3,
        http_client: Optional[httpx.Client] = None,
    ) -> None:
        _resolve_credentials(api_key, access_token)
        self._transport = _Transport(
            base_url=base_url,
            api_key=api_key,
            access_token=access_token,
            workspace_id=workspace_id,
            timeout=timeout,
            max_retries=max_retries,
            client=http_client,
        )
        self.events = Events(self._transport)
        self.endpoints = Endpoints(self._transport)
        self.api_keys = ApiKeys(self._transport)
        self.alerts = Alerts(self._transport)
        self.deliveries = Deliveries(self._transport)
        self.analytics = Analytics(self._transport)
        self.auth = Auth(self._transport)
        # No client/network needed to verify — exposed for surface symmetry with JS.
        self.webhooks: Type[Webhook] = Webhook

    def close(self) -> None:
        self._transport.close()

    def __enter__(self) -> Hookforge:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()


class AsyncHookforge:
    """Asynchronous Hookforge client — same surface as :class:`Hookforge`, awaitable.

    The only client exposing ``deliveries.stream()`` (the JWT-gated realtime feed).
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        access_token: Optional[str] = None,
        workspace_id: Optional[str] = None,
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = 30.0,
        max_retries: int = 3,
        http_client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        _resolve_credentials(api_key, access_token)
        self._transport = _AsyncTransport(
            base_url=base_url,
            api_key=api_key,
            access_token=access_token,
            workspace_id=workspace_id,
            timeout=timeout,
            max_retries=max_retries,
            client=http_client,
        )
        self.events = AsyncEvents(self._transport)
        self.endpoints = AsyncEndpoints(self._transport)
        self.api_keys = AsyncApiKeys(self._transport)
        self.alerts = AsyncAlerts(self._transport)
        self.deliveries = AsyncDeliveries(self._transport)
        self.analytics = AsyncAnalytics(self._transport)
        self.auth = AsyncAuth(self._transport)
        self.webhooks: Type[Webhook] = Webhook

    async def aclose(self) -> None:
        await self._transport.aclose()

    async def __aenter__(self) -> AsyncHookforge:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.aclose()
