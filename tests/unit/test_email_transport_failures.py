"""Email transport failures: invitations surface a clean 503, alerts record FAILED.

The SMTP adapters must translate every transport failure (refused/unreachable host,
DNS, timeout, TLS, auth, server rejection) into the application's
`EmailDeliveryError`, carrying a fixed, client-safe message — never the host, port,
credentials or the server's reply. Before this, a raw `ConnectionRefusedError` /
`smtplib.SMTPException` escaped `InvitationUseCases.create` unmapped and the client
got a generic `500 internal_error`.

- Invitations: the error propagates (the request transaction rolls back, so no
  invitation exists without its email) and the API answers `503 {detail, code}`.
- Alerts: `EvaluateAlertRules` records a FAILED notification, does not start the
  cooldown, and returns normally — the Beat task never crashes on a dead SMTP server.
"""

from __future__ import annotations

import smtplib
import socket
from uuid import uuid4

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr

from application.dtos.audit_dtos import AuditContext
from application.dtos.invitation_dtos import InvitationInput
from application.exceptions import EmailDeliveryError
from application.use_cases.evaluate_alert_rules import EvaluateAlertRules
from domain.entities.alert_notification import AlertNotificationStatus
from domain.entities.alert_rule import AlertChannel, AlertDestination, AlertRule
from infrastructure.config.settings import SmtpSettings
from infrastructure.notifications.smtp_email_sender import SmtpEmailSender
from infrastructure.notifications.smtp_notification_sender import SmtpNotificationSender
from presentation.exception_handlers import register_exception_handlers

_HOST = "smtp.internal.example"
_PORT = 2525
_SERVER_REPLY = b"5.7.8 secret-relay-banner rejected mailer@internal"

# Each entry: (stage that fails, exception it raises). Covers the "unconfigured"
# default (nothing listening on localhost:587 -> refused), DNS, timeouts, TLS, auth
# and an outright server rejection.
_FAILURES: list[tuple[str, BaseException]] = [
    ("connect", ConnectionRefusedError(61, "Connection refused")),
    ("connect", socket.gaierror(8, f"nodename nor servname provided: {_HOST}")),
    ("connect", TimeoutError("timed out")),
    ("starttls", smtplib.SMTPNotSupportedError("STARTTLS extension not supported")),
    ("login", smtplib.SMTPAuthenticationError(535, _SERVER_REPLY)),
    ("send", smtplib.SMTPRecipientsRefused({"x@example.com": (550, _SERVER_REPLY)})),
    ("send", smtplib.SMTPServerDisconnected("Connection unexpectedly closed")),
]


class _FailingSMTP:
    """smtplib.SMTP stand-in that raises `error` at `stage`."""

    stage: str = "connect"
    error: BaseException = ConnectionRefusedError()
    sent = 0

    def __init__(self, host: str, port: int, timeout: float | None = None) -> None:
        self._maybe_fail("connect")

    def _maybe_fail(self, stage: str) -> None:
        if type(self).stage == stage:
            raise type(self).error

    def __enter__(self) -> _FailingSMTP:
        return self

    def __exit__(self, *exc: object) -> bool:
        return False

    def starttls(self, context: object = None) -> None:
        self._maybe_fail("starttls")

    def login(self, user: str, password: str) -> None:
        self._maybe_fail("login")

    def send_message(self, message: object) -> None:
        self._maybe_fail("send")
        type(self).sent += 1


@pytest.fixture
def failing_smtp(monkeypatch: pytest.MonkeyPatch) -> type[_FailingSMTP]:
    _FailingSMTP.sent = 0
    monkeypatch.setattr(smtplib, "SMTP", _FailingSMTP)
    return _FailingSMTP


def _settings(**kw: object) -> SmtpSettings:
    defaults: dict[str, object] = {
        "host": _HOST,
        "port": _PORT,
        "username": "mailer",
        "password": SecretStr("s3cr3t-pw"),
        "from_addr": "no-reply@hookforge.test",
        "use_tls": True,
        "approved_alert_recipients": ("ops@example.com",),
    }
    defaults.update(kw)
    return SmtpSettings(_env_file=None, **defaults)  # type: ignore[arg-type]


def _assert_client_safe(message: str) -> None:
    for leaked in (_HOST, str(_PORT), "s3cr3t-pw", "mailer", "secret-relay-banner"):
        assert leaked not in message


class TestSmtpAdaptersTranslateTransportFailures:
    @pytest.mark.parametrize(("stage", "error"), _FAILURES)
    async def test_email_sender_raises_email_delivery_error(
        self, failing_smtp, stage, error
    ) -> None:
        failing_smtp.stage, failing_smtp.error = stage, error
        with pytest.raises(EmailDeliveryError) as info:
            await SmtpEmailSender(_settings()).send("x@example.com", "s", "b")
        _assert_client_safe(str(info.value))
        assert info.value.__cause__ is error  # kept server-side for debugging only

    @pytest.mark.parametrize(("stage", "error"), _FAILURES)
    async def test_notification_sender_raises_email_delivery_error(
        self, failing_smtp, stage, error
    ) -> None:
        failing_smtp.stage, failing_smtp.error = stage, error
        with pytest.raises(EmailDeliveryError) as info:
            await SmtpNotificationSender(_settings()).send(
                AlertChannel.EMAIL, "ops@example.com", "s", "b"
            )
        _assert_client_safe(str(info.value))

    async def test_header_injection_guard_is_not_reported_as_a_transport_error(
        self, failing_smtp
    ) -> None:
        # A CR/LF recipient is a caller bug, not an outage — it must stay distinct.
        with pytest.raises(ValueError, match="line break"):
            await SmtpEmailSender(_settings()).send("a@example.com\nBcc: b@x", "s", "b")


class TestInvitationCreateWhenEmailFails:
    async def test_create_propagates_email_delivery_error(
        self, invitation_use_cases, email_sender
    ) -> None:
        async def _down(to: str, subject: str, body: str) -> None:
            raise EmailDeliveryError()

        email_sender.send = _down  # type: ignore[method-assign]
        with pytest.raises(EmailDeliveryError):
            await invitation_use_cases.create(
                AuditContext(actor_user_id=uuid4()),
                InvitationInput(
                    workspace_id=uuid4(), email="new@example.com", role="member"
                ),
            )

    @pytest.mark.parametrize(("stage", "error"), _FAILURES)
    async def test_api_answers_503_with_a_client_safe_envelope(
        self, failing_smtp, stage, error
    ) -> None:
        # Throwaway app with the real exception handlers and the real SMTP adapter:
        # the route does exactly what InvitationUseCases.create does last.
        failing_smtp.stage, failing_smtp.error = stage, error
        app = FastAPI()
        register_exception_handlers(app)
        sender = SmtpEmailSender(_settings())

        @app.post("/invitations")
        async def _create() -> dict[str, bool]:
            await sender.send("new@example.com", "invite", "link")
            return {"ok": True}

        transport = ASGITransport(app=app, raise_app_exceptions=False)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.post("/invitations")

        assert response.status_code == 503
        body = response.json()
        assert set(body) == {"detail", "code"}
        assert (
            body["code"] == "EmailDeliveryError"
        )  # class name, like every domain code
        assert "email delivery is not configured" in body["detail"].lower()
        _assert_client_safe(response.text)


class TestAlertEvaluationWhenSmtpFails:
    @pytest.mark.parametrize(("stage", "error"), _FAILURES)
    async def test_records_failed_notification_and_does_not_raise(
        self,
        failing_smtp,
        stage,
        error,
        alert_rule_repo,
        alert_notification_repo,
        delivery_repo,
        workspace_repo,
    ) -> None:
        failing_smtp.stage, failing_smtp.error = stage, error
        use_case = EvaluateAlertRules(
            alert_rule_repo,
            alert_notification_repo,
            delivery_repo,
            SmtpNotificationSender(_settings()),  # the real adapter, as the Beat task
            workspace_repo,
        )
        rule = AlertRule(
            workspace_id=uuid4(),
            failure_threshold=3,
            window_minutes=60,
            channel=AlertChannel.EMAIL,
            destination=AlertDestination("ops@example.com", AlertChannel.EMAIL),
        )
        await alert_rule_repo.save(rule)
        delivery_repo.failure_count_result = 5

        assert await use_case.evaluate_rule(rule.id) is False

        logged = await alert_notification_repo.list_by_rule(rule.id)
        assert [n.status for n in logged] == [AlertNotificationStatus.FAILED]
        # FAILED never starts the cooldown: once SMTP recovers, the next tick sends.
        failing_smtp.stage = "never"
        assert await use_case.evaluate_rule(rule.id) is True
        assert failing_smtp.sent == 1
