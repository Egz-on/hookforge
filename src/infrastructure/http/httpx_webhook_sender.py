"""httpx implementation of the `WebhookSender` port.

Anti-corruption: no `httpx.*` type leaks upward, and post() NEVER raises on a
delivery failure — timeouts, connection/TLS errors, and even a malformed URL
(httpx.InvalidURL, which is *not* an httpx.HTTPError) all come back as
`SendResult(status_code=None)`, so the use case owns the retry decision and a
poison endpoint can never crash the worker into an immortal retry loop.

Defensive reads: the response body is streamed and capped at
`max_response_body_bytes`, and the whole exchange is bounded by an overall
deadline — a hostile receiver cannot exhaust worker memory or stall a task
indefinitely by slow-dripping an unbounded body.
"""

from __future__ import annotations

import time

import anyio
import httpx

from application.ports.webhook_sender import SendResult, WebhookSender
from application.services.webhook_url_guard import WebhookUrlGuard
from domain.exceptions.domain_exceptions import UnsafeWebhookURLError


class HttpxWebhookSender(WebhookSender):
    def __init__(
        self,
        client: httpx.AsyncClient,
        max_response_body_bytes: int,
        total_deadline_seconds: float,
        url_guard: WebhookUrlGuard,
    ) -> None:
        self._client = client
        # Resolve the canonical HTTP authority once and connect only to a vetted IP.
        self._url_guard = url_guard
        # Response bodies are attacker-controlled input headed for delivery_attempts:
        # cap them (unbounded/sensitive data) — measured in BYTES off the wire, not
        # decoded characters.
        self._max_response_body_bytes = max_response_body_bytes
        # A hard wall-clock ceiling on the whole request+read; httpx's per-operation
        # timeouts do not bound a slow-drip body, so we enforce our own.
        self._total_deadline_seconds = total_deadline_seconds

    async def post(self, url: str, body: bytes, headers: dict[str, str]) -> SendResult:
        start = time.monotonic()
        try:
            with anyio.fail_after(self._total_deadline_seconds):
                # HTTPX canonicalizes IDNA once. The guard must see the same ASCII
                # authority as TLS/HTTP, not a separately encoded Unicode hostname.
                target = httpx.URL(url)
                addresses = await self._url_guard.ensure_safe(str(target))
                request_headers = httpx.Headers(headers)
                request_headers["Accept-Encoding"] = "identity"
                # Pinned IPs can be shared by unrelated TLS origins. Never reuse a
                # connection authenticated for another hostname (HTTP/1.1 only).
                request_headers["Connection"] = "close"
                extensions: dict[str, str] = {}
                if addresses:
                    request_headers["Host"] = target.netloc.decode("ascii")
                    extensions["sni_hostname"] = target.raw_host.decode("ascii")
                    target = target.copy_with(host=addresses[0])
                return await self._send(
                    target, body, request_headers, extensions, start
                )
        except UnsafeWebhookURLError as exc:
            return self._failure(start, f"blocked (ssrf): {exc.reason}")
        except TimeoutError:
            return self._failure(start, "total deadline exceeded")
        except Exception as exc:  # noqa: BLE001 — the port contract is "never raises"
            # Any transport-layer failure (httpx.HTTPError, httpx.InvalidURL,
            # ssl errors, decode errors) becomes a no-response result; the delivery
            # is marked failed and retried/dead-lettered by the use case.
            return self._failure(start, f"{type(exc).__name__}: {exc}")

    async def _send(
        self,
        url: httpx.URL,
        body: bytes,
        headers: httpx.Headers,
        extensions: dict[str, str],
        start: float,
    ) -> SendResult:
        # Stream so we can stop reading once we hit the byte cap — never buffer the
        # full (possibly huge) body into memory.
        async with self._client.stream(
            "POST",
            url,
            content=body,
            headers=headers,
            extensions=extensions,
            follow_redirects=False,
        ) as response:
            # Do not let HTTPX decompress untrusted data before our byte limit.
            # A compressed response is still an HTTP outcome, but its optional
            # diagnostic body is omitted. Webhook receivers should honor identity.
            if (
                response.headers.get("Content-Encoding", "identity").lower()
                != "identity"
            ):
                return SendResult(
                    status_code=response.status_code,
                    latency_ms=int((time.monotonic() - start) * 1000),
                    body_snippet="[encoded response body omitted]",
                )
            chunks: list[bytes] = []
            read = 0
            async for chunk in response.aiter_bytes():
                chunks.append(chunk[: self._max_response_body_bytes - read])
                read += len(chunk)
                if read >= self._max_response_body_bytes:
                    break
            # PostgreSQL TEXT cannot represent U+0000, even though UTF-8 can.
            snippet = (
                b"".join(chunks)
                .decode("utf-8", errors="replace")
                .replace("\x00", "\ufffd")
            )
        latency_ms = int((time.monotonic() - start) * 1000)
        return SendResult(
            status_code=response.status_code,
            latency_ms=latency_ms,
            body_snippet=snippet,
        )

    def _failure(self, start: float, reason: str) -> SendResult:
        latency_ms = int((time.monotonic() - start) * 1000)
        return SendResult(
            status_code=None,
            latency_ms=latency_ms,
            body_snippet=reason[: self._max_response_body_bytes],
        )
