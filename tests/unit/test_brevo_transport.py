"""Unit tests for `BrevoApiMailTransport` — httpx.MockTransport, no network.

add-brevo-api-email-transport, spec `email-delivery` (Brevo request contents, success
criterion, connection safety, client-safe failures). Each test names its scenario.
"""

from __future__ import annotations

import json

import httpx
import pytest
from pydantic import SecretStr

from application.exceptions import EmailDeliveryError
from infrastructure.notifications.brevo_transport import (
    BREVO_SEND_URL,
    BrevoApiMailTransport,
    build_brevo_client,
)

_KEY = "xkeysib-unit-test-key"


class _Recorder:
    """MockTransport handler that records requests and answers with `response`."""

    def __init__(
        self,
        status: int = 201,
        *,
        headers: dict[str, str] | None = None,
        raises: Exception | None = None,
    ) -> None:
        self.status = status
        self.headers = headers or {}
        self.raises = raises
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.raises is not None:
            raise self.raises
        return httpx.Response(
            self.status, headers=self.headers, json={"messageId": "<id@brevo>"}
        )


def _transport(
    recorder: _Recorder, from_addr: str = "alerts@example.com"
) -> BrevoApiMailTransport:
    return BrevoApiMailTransport(
        SecretStr(_KEY), from_addr, http_transport=httpx.MockTransport(recorder)
    )


def _payload(request: httpx.Request) -> dict[str, object]:
    return json.loads(request.content)


def _assert_client_safe(error: EmailDeliveryError) -> None:
    assert "email delivery is not configured" in str(error).lower()
    for leaked in (_KEY, "ops@example.com", "api.brevo.com"):
        assert leaked not in str(error)
    # The chained cause is a status/class summary, never the httpx request (whose
    # headers carry the API key), and no implicit context is attached.
    cause = error.__cause__
    assert cause is not None
    assert not isinstance(cause, httpx.HTTPError)
    assert _KEY not in repr(cause)
    assert cause.__context__ is None


class TestRequestContents:
    async def test_bare_sender_address(self) -> None:
        # Scenario: Bare sender address.
        recorder = _Recorder()
        await _transport(recorder).send("ops@example.com", "s", "b")
        assert _payload(recorder.requests[0])["sender"] == {
            "email": "alerts@example.com"
        }

    async def test_sender_address_with_a_display_name(self) -> None:
        # Scenario: Sender address with a display name.
        recorder = _Recorder()
        await _transport(recorder, "Hookforge Alerts <alerts@example.com>").send(
            "ops@example.com", "s", "b"
        )
        assert _payload(recorder.requests[0])["sender"] == {
            "name": "Hookforge Alerts",
            "email": "alerts@example.com",
        }

    async def test_alert_notification_over_brevo(self) -> None:
        # Scenario: Alert notification over Brevo.
        recorder = _Recorder()
        await _transport(recorder).send(
            "ops@example.com", "[Hookforge] alert", "rule 42: 5 failures in 60 min"
        )
        assert len(recorder.requests) == 1
        request = recorder.requests[0]
        assert request.method == "POST"
        assert str(request.url) == "https://api.brevo.com/v3/smtp/email"
        assert request.headers["api-key"] == _KEY
        assert request.headers["accept"] == "application/json"
        assert request.headers["content-type"] == "application/json"
        assert _payload(request) == {
            "sender": {"email": "alerts@example.com"},
            "to": [{"email": "ops@example.com"}],
            "subject": "[Hookforge] alert",
            "textContent": "rule 42: 5 failures in 60 min",
        }

    async def test_invitation_link_body_is_sent_verbatim(self) -> None:
        # Scenario: Invitation link body is sent verbatim.
        body = (
            "You've been invited.\n\n"
            "https://app.example.com/invitations/accept?token=Zx_9-abc&x=1\n"
            "  trailing spaces and ünïcode  \n"
        )
        recorder = _Recorder()
        await _transport(recorder).send("new.member@example.com", "invite", body)
        payload = _payload(recorder.requests[0])
        assert payload["textContent"] == body
        assert payload["to"] == [{"email": "new.member@example.com"}]
        assert set(payload) == {"sender", "to", "subject", "textContent"}

    async def test_endpoint_is_not_configurable(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # Scenario: Endpoint is not configurable. httpx ignores environment proxies
        # whenever a transport is injected, so the proxy check inspects the real
        # (production) client: with trust_env on it would mount the proxy below.
        for name in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"):
            monkeypatch.setenv(name, "http://127.0.0.1:9")
        async with build_brevo_client(None) as client:
            assert client._mounts == {}  # no proxy route for any URL
        recorder = _Recorder()
        await _transport(recorder).send("ops@example.com", "s", "b")
        assert [str(r.url) for r in recorder.requests] == [BREVO_SEND_URL]
        assert BREVO_SEND_URL == "https://api.brevo.com/v3/smtp/email"


class TestClientConfiguration:
    async def test_client_is_built_safely(self) -> None:
        # Scenarios: Redirect is not followed; Invalid TLS certificate; Brevo does not
        # answer in time — the client never follows redirects, never trusts the
        # environment, verifies TLS, and bounds every phase at 10 s.
        async with build_brevo_client(None) as client:
            assert client.follow_redirects is False
            assert client.trust_env is False
            assert client.timeout == httpx.Timeout(10.0)
            pool = client._transport._pool  # type: ignore[attr-defined]
            assert pool._ssl_context.verify_mode.name == "CERT_REQUIRED"
            assert pool._ssl_context.check_hostname is True


class TestSuccessCriterion:
    @pytest.mark.parametrize("status", [200, 201, 202])
    async def test_brevo_accepts_the_message(self, status: int) -> None:
        # Scenario: Brevo accepts the message (transport half).
        await _transport(_Recorder(status)).send("ops@example.com", "s", "b")

    @pytest.mark.parametrize(
        "status", [302, 307, 400, 401, 402, 403, 404, 429, 500, 502, 503]
    )
    async def test_brevo_answers_with_a_non_2xx_status(self, status: int) -> None:
        # Scenarios: Brevo answers with a non-2xx status; Brevo rejects the API key
        # (401); Brevo rate limit (429).
        with pytest.raises(EmailDeliveryError) as info:
            await _transport(_Recorder(status)).send("ops@example.com", "s", "b")
        _assert_client_safe(info.value)

    async def test_redirect_is_not_followed(self) -> None:
        # Scenario: Redirect is not followed.
        recorder = _Recorder(307, headers={"Location": "http://127.0.0.1/"})
        with pytest.raises(EmailDeliveryError):
            await _transport(recorder).send("ops@example.com", "s", "b")
        assert [str(r.url) for r in recorder.requests] == [BREVO_SEND_URL]


class TestTransportFailures:
    @pytest.mark.parametrize(
        "error",
        [
            # Scenario: Brevo host unreachable.
            httpx.ConnectError("[Errno 61] Connection refused"),
            # Scenario: Brevo DNS failure.
            httpx.ConnectError("[Errno 8] nodename nor servname provided"),
            # Scenario: Invalid TLS certificate.
            httpx.ConnectError("[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify"),
            # Scenario: Brevo does not answer in time.
            httpx.ConnectTimeout("timed out"),
            httpx.ReadTimeout("timed out"),
            httpx.WriteTimeout("timed out"),
            httpx.PoolTimeout("timed out"),
            httpx.RemoteProtocolError("Server disconnected without sending a response"),
        ],
        ids=lambda e: type(e).__name__,
    )
    async def test_transport_error_becomes_email_delivery_error(
        self, error: Exception
    ) -> None:
        recorder = _Recorder(raises=error)
        with pytest.raises(EmailDeliveryError) as info:
            await _transport(recorder).send("ops@example.com", "s", "b")
        _assert_client_safe(info.value)
        # Never retried (e.g. without TLS verification): exactly one attempt.
        assert len(recorder.requests) == 1


class TestConstruction:
    def test_unusable_sender_is_rejected(self) -> None:
        with pytest.raises(ValueError, match="SMTP_FROM_ADDR"):
            BrevoApiMailTransport(SecretStr(_KEY), "not-an-address")

    def test_api_key_is_not_in_repr(self) -> None:
        transport = BrevoApiMailTransport(SecretStr(_KEY), "alerts@example.com")
        assert _KEY not in repr(transport)
        assert _KEY not in repr(vars(transport))
