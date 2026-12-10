"""The ``events`` namespace — send events (``POST /events/send``)."""

from __future__ import annotations

from typing import Any, Mapping, Optional

import httpx

from hookforge._transport import _AsyncTransport, _Request, _Transport
from hookforge.models import EventSendResult


def _send_request(
    event_type: str,
    payload: Mapping[str, Any],
    idempotency_key: Optional[str],
) -> _Request:
    body: dict[str, Any] = {"event_type": event_type, "payload": dict(payload)}
    if idempotency_key is not None:
        body["idempotency_key"] = idempotency_key
    # A send is safe to auto-retry ONLY when the caller supplied an idempotency key
    # (the server's UK collapses the duplicate). Un-keyed sends are never retried.
    return _Request(
        "POST", "/events/send", json=body, idempotent=idempotency_key is not None
    )


def _parse(response: httpx.Response) -> EventSendResult:
    return EventSendResult.from_wire(response.json())


class Events:
    def __init__(self, transport: _Transport) -> None:
        self._t = transport

    def send(
        self,
        event_type: str,
        payload: Mapping[str, Any],
        *,
        idempotency_key: Optional[str] = None,
    ) -> EventSendResult:
        """Send an event. Returns 202 (new) or, on an idempotency hit, 200 with
        ``duplicate=True`` and the existing message."""
        return _parse(self._t.send(_send_request(event_type, payload, idempotency_key)))


class AsyncEvents:
    def __init__(self, transport: _AsyncTransport) -> None:
        self._t = transport

    async def send(
        self,
        event_type: str,
        payload: Mapping[str, Any],
        *,
        idempotency_key: Optional[str] = None,
    ) -> EventSendResult:
        """See :meth:`Events.send`."""
        return _parse(
            await self._t.send(_send_request(event_type, payload, idempotency_key))
        )
