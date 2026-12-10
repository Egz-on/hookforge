"""Port for the outbound webhook HTTP POST.

WebhookSender hides the HTTP client (httpx in infrastructure) behind a contract
the application can fake in unit tests. SendResult is part of the contract — a
plain dataclass, so no httpx type leaks above the adapter (anti-corruption).
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class SendResult:
    status_code: (
        int | None
    )  # None when no HTTP response arrived (timeout / connection error)
    latency_ms: int
    body_snippet: (
        str | None
    )  # response body truncated by the adapter; error text on transport failure


class WebhookSender(ABC):
    @abstractmethod
    async def post(
        self, url: str, body: bytes, headers: dict[str, str]
    ) -> SendResult: ...

    # Never raises on delivery failure — timeouts and connection errors come back
    # as SendResult(status_code=None), so the use case owns the retry decision.
