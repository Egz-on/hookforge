"""Unit tests for HttpxWebhookSender — httpx.MockTransport, no network."""

from __future__ import annotations

import httpx
import pytest

from application.ports.host_resolver import HostResolver
from application.services.webhook_url_guard import WebhookUrlGuard
from infrastructure.http.httpx_webhook_sender import HttpxWebhookSender

# The sender enforces delivery-time SSRF re-checks + DoS body caps + the never-raises
# contract — all delivery-safety controls, so run it under `-m security`.
pytestmark = pytest.mark.security

URL = "https://receiver.example.com/hooks"
BODY = b'{"id":"m1"}'
HEADERS = {"Content-Type": "application/json", "X-Hookforge-Signature": "t=1,v1=abc"}

MAX_BODY = 64
DEADLINE = 10.0


class _MapResolver(HostResolver):
    def __init__(self, mapping: dict[str, list[str]]) -> None:
        self._mapping = mapping

    async def resolve(self, host: str) -> list[str]:
        return self._mapping.get(host, [])


# Permissive guard for the transport tests — they use MockTransport, never real DNS.
_PERMISSIVE_GUARD = WebhookUrlGuard(_MapResolver({}), allow_private_targets=True)


def _sender(handler, guard: WebhookUrlGuard = _PERMISSIVE_GUARD) -> HttpxWebhookSender:
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return HttpxWebhookSender(
        client,
        max_response_body_bytes=MAX_BODY,
        total_deadline_seconds=DEADLINE,
        url_guard=guard,
    )


class TestPost:
    async def test_connection_is_pinned_with_original_host_and_tls_name(self) -> None:
        seen = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request)
            assert request.url.host == "93.184.216.34"
            assert request.headers["Host"] == "xn--fa-hia.example:8443"
            assert request.extensions["sni_hostname"] == "xn--fa-hia.example"
            assert request.headers["Connection"] == "close"
            assert request.content == BODY
            return httpx.Response(200, text="ok")

        strict = WebhookUrlGuard(
            _MapResolver({"xn--fa-hia.example": ["93.184.216.34"]})
        )
        result = await _sender(handler, strict).post(
            "https://faß.example:8443/hook", BODY, HEADERS
        )
        assert result.status_code == 200
        assert len(seen) == 1

    async def test_redirect_cannot_reach_a_private_target(self) -> None:
        seen = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append(str(request.url))
            return httpx.Response(302, headers={"Location": "http://127.0.0.1/secret"})

        client = httpx.AsyncClient(
            transport=httpx.MockTransport(handler), follow_redirects=True
        )
        sender = HttpxWebhookSender(client, MAX_BODY, DEADLINE, _PERMISSIVE_GUARD)
        result = await sender.post(URL, BODY, HEADERS)
        assert result.status_code == 302
        assert seen == [URL]
        await client.aclose()

    async def test_compressed_body_is_not_read_or_decompressed(self) -> None:
        class UnreadBody(httpx.AsyncByteStream):
            async def __aiter__(self):
                raise AssertionError("encoded body must not be read")
                yield b""  # pragma: no cover

        def handler(request: httpx.Request) -> httpx.Response:
            assert request.headers["Accept-Encoding"] == "identity"
            return httpx.Response(
                200, headers={"Content-Encoding": "gzip"}, stream=UnreadBody()
            )

        result = await _sender(handler).post(URL, BODY, HEADERS)
        assert result.status_code == 200
        assert result.body_snippet == "[encoded response body omitted]"

    async def test_nul_response_can_be_persisted_in_postgres_text(self) -> None:
        result = await _sender(
            lambda r: httpx.Response(503, content=b"bad\x00body")
        ).post(URL, BODY, HEADERS)
        assert result.status_code == 503
        assert result.body_snippet == "bad\ufffdbody"

    async def test_2xx_captures_status_latency_and_body(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            assert request.content == BODY  # raw bytes forwarded untouched
            assert request.headers["X-Hookforge-Signature"] == "t=1,v1=abc"
            return httpx.Response(200, text="ok")

        result = await _sender(handler).post(URL, BODY, HEADERS)

        assert result.status_code == 200
        assert result.latency_ms >= 0
        assert result.body_snippet == "ok"

    async def test_5xx_is_a_result_not_an_exception(self) -> None:
        result = await _sender(lambda r: httpx.Response(503, text="down")).post(
            URL, BODY, HEADERS
        )
        assert result.status_code == 503
        assert result.body_snippet == "down"

    async def test_response_body_is_truncated(self) -> None:
        result = await _sender(lambda r: httpx.Response(200, text="x" * 10_000)).post(
            URL, BODY, HEADERS
        )
        assert result.body_snippet == "x" * MAX_BODY

    async def test_timeout_returns_none_status_with_error_snippet(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectTimeout("connect timed out")

        result = await _sender(handler).post(URL, BODY, HEADERS)

        # Transport failure: no HTTP response — the use case owns the retry.
        assert result.status_code is None
        assert "ConnectTimeout" in (result.body_snippet or "")

    async def test_connection_error_returns_none_status(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("refused")

        result = await _sender(handler).post(URL, BODY, HEADERS)

        assert result.status_code is None
        assert "ConnectError" in (result.body_snippet or "")

    async def test_invalid_url_does_not_escape_the_never_raises_contract(self) -> None:
        # httpx.InvalidURL is NOT an httpx.HTTPError — it must still be caught, or a
        # malformed stored URL would crash the worker into an immortal retry loop.
        client = httpx.AsyncClient(
            transport=httpx.MockTransport(lambda r: httpx.Response(200))
        )
        sender = HttpxWebhookSender(
            client,
            max_response_body_bytes=MAX_BODY,
            total_deadline_seconds=DEADLINE,
            url_guard=_PERMISSIVE_GUARD,
        )
        result = await sender.post("https://example.com/a\nb", BODY, HEADERS)

        assert result.status_code is None  # no exception escaped
        assert "InvalidURL" in (result.body_snippet or "")

    async def test_ssrf_rebinding_target_is_refused_without_posting(self) -> None:
        # A host that (now) resolves to a private IP must be refused BEFORE any POST —
        # the DNS-rebinding defense. The transport handler must never run.
        posted = False

        def handler(request: httpx.Request) -> httpx.Response:
            nonlocal posted
            posted = True
            return httpx.Response(200)

        strict = WebhookUrlGuard(_MapResolver({"rebind.example.com": ["10.0.0.5"]}))
        result = await _sender(handler, strict).post(
            "https://rebind.example.com/hook", BODY, HEADERS
        )

        assert posted is False  # never connected
        assert result.status_code is None
        assert "ssrf" in (result.body_snippet or "")
