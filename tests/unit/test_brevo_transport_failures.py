"""Brevo transport end to end with the real adapters: 503 for invitations, FAILED for alerts.

Mirrors `test_email_transport_failures.py` (the SMTP counterpart) with the Brevo
transport on an `httpx.MockTransport` — no network. add-brevo-api-email-transport, spec
`email-delivery`: invitation/alert failure handling, success criterion, approved
recipients for every transport, and non-disclosure in logs and responses.
"""

from __future__ import annotations

import logging
import smtplib
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr

from application.exceptions import EmailDeliveryError
from application.use_cases.evaluate_alert_rules import EvaluateAlertRules
from domain.entities.alert_notification import AlertNotificationStatus
from domain.entities.alert_rule import AlertChannel, AlertDestination, AlertRule
from infrastructure.config.settings import SmtpSettings
from infrastructure.notifications.brevo_transport import BrevoApiMailTransport
from infrastructure.notifications.email_notification_sender import (
    EmailNotificationSender,
)
from infrastructure.notifications.mail_transport import MailTransport
from infrastructure.notifications.smtp_transport import SmtpMailTransport
from infrastructure.notifications.transactional_email_sender import (
    TransactionalEmailSender,
)
from presentation.exception_handlers import register_exception_handlers

_KEY = "xkeysib-failure-test-key"
_RECIPIENT = "ops@example.com"
_INVITE_LINK = "https://app.example.com/invitations/accept?token=SECRET-INVITE-TOKEN"


class _Brevo:
    """Switchable MockTransport handler: answers `status` and records requests."""

    def __init__(self, status: int = 201, body: str = "") -> None:
        self.status = status
        self.body = body
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return httpx.Response(self.status, text=self.body)

    def transport(self) -> BrevoApiMailTransport:
        return BrevoApiMailTransport(
            SecretStr(_KEY),
            "Hookforge Alerts <alerts@example.com>",
            http_transport=httpx.MockTransport(self),
        )


def _rule(destination: str = _RECIPIENT) -> AlertRule:
    return AlertRule(
        workspace_id=uuid4(),
        failure_threshold=3,
        window_minutes=60,
        channel=AlertChannel.EMAIL,
        destination=AlertDestination(destination, AlertChannel.EMAIL),
    )


@pytest.fixture
def evaluate(alert_rule_repo, alert_notification_repo, delivery_repo, workspace_repo):
    def _build(transport: MailTransport, approved=(_RECIPIENT,)) -> EvaluateAlertRules:
        return EvaluateAlertRules(
            alert_rule_repo,
            alert_notification_repo,
            delivery_repo,
            EmailNotificationSender(transport, approved),  # as the Beat task wires it
            workspace_repo,
        )

    return _build


class TestInvitationWhenBrevoIsUnavailable:
    @pytest.mark.parametrize("status", [401, 429, 500, 503])
    async def test_api_answers_503_with_a_client_safe_envelope(
        self, status: int
    ) -> None:
        # Scenario: Invitation when Brevo is unavailable (response half; the
        # rollback half is in tests/integration/test_phase6_routers.py).
        brevo = _Brevo(status, body=f'{{"message":"Key {_KEY} not found"}}')
        sender = TransactionalEmailSender(brevo.transport())
        app = FastAPI()
        register_exception_handlers(app)

        @app.post("/invitations")
        async def _create() -> dict[str, bool]:
            await sender.send("new.member@example.com", "invite", _INVITE_LINK)
            return {"ok": True}

        transport = ASGITransport(app=app, raise_app_exceptions=False)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.post("/invitations")

        assert response.status_code == 503
        body = response.json()
        assert set(body) == {"detail", "code"}
        assert body["code"] == "EmailDeliveryError"
        assert "email delivery is not configured" in body["detail"].lower()
        for leaked in (_KEY, "new.member@example.com", _INVITE_LINK):
            assert leaked not in response.text
        assert "brevo" not in response.text.lower()


class TestAlertsOverBrevo:
    async def test_brevo_accepts_the_message(
        self, evaluate, alert_rule_repo, alert_notification_repo, delivery_repo
    ) -> None:
        # Scenario: Brevo accepts the message — recorded SENT, cooldown starts.
        brevo = _Brevo(201)
        use_case = evaluate(brevo.transport())
        rule = _rule()
        await alert_rule_repo.save(rule)
        delivery_repo.failure_count_result = 5

        assert await use_case.evaluate_rule(rule.id) is True
        logged = await alert_notification_repo.list_by_rule(rule.id)
        assert [n.status for n in logged] == [AlertNotificationStatus.SENT]
        # Inside the cooldown the next evaluation sends nothing.
        assert await use_case.evaluate_rule(rule.id) is False
        assert len(brevo.requests) == 1

    async def test_alert_when_brevo_is_unavailable_then_retries(
        self, evaluate, alert_rule_repo, alert_notification_repo, delivery_repo
    ) -> None:
        # Scenarios: Alert when Brevo is unavailable; Next evaluation retries after a
        # failure.
        brevo = _Brevo(500)
        use_case = evaluate(brevo.transport())
        rule = _rule()
        await alert_rule_repo.save(rule)
        delivery_repo.failure_count_result = 5

        assert await use_case.evaluate_rule(rule.id) is False  # no raise
        logged = await alert_notification_repo.list_by_rule(rule.id)
        assert [n.status for n in logged] == [AlertNotificationStatus.FAILED]

        brevo.status = 201  # Brevo recovers: FAILED started no cooldown
        assert await use_case.evaluate_rule(rule.id) is True
        assert len(brevo.requests) == 2


class _RecordingSMTP:
    instances: list[_RecordingSMTP] = []

    def __init__(self, host: str, port: int, timeout: float | None = None) -> None:
        type(self).instances.append(self)

    def __enter__(self) -> _RecordingSMTP:
        return self

    def __exit__(self, *exc: object) -> bool:
        return False

    def starttls(self, context: object = None) -> None: ...

    def login(self, user: str, password: str) -> None: ...

    def send_message(self, message: object) -> None: ...


class TestApprovedRecipientsForEveryTransport:
    async def test_unapproved_alert_recipient_with_the_brevo_transport(
        self, evaluate, alert_rule_repo, alert_notification_repo, delivery_repo
    ) -> None:
        # Scenario: Unapproved alert recipient with the Brevo transport.
        brevo = _Brevo(201)
        use_case = evaluate(brevo.transport(), approved=("other@example.com",))
        rule = _rule("someone@example.com")
        await alert_rule_repo.save(rule)
        delivery_repo.failure_count_result = 5

        assert await use_case.evaluate_rule(rule.id) is False
        assert brevo.requests == []
        logged = await alert_notification_repo.list_by_rule(rule.id)
        assert [n.status for n in logged] == [AlertNotificationStatus.FAILED]

    async def test_unapproved_alert_recipient_with_the_smtp_transport(
        self,
        evaluate,
        alert_rule_repo,
        alert_notification_repo,
        delivery_repo,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        # Scenario: Unapproved alert recipient with the SMTP transport.
        _RecordingSMTP.instances = []
        monkeypatch.setattr(smtplib, "SMTP", _RecordingSMTP)
        smtp = SmtpMailTransport(SmtpSettings(_env_file=None))
        use_case = evaluate(smtp, approved=("other@example.com",))
        rule = _rule("someone@example.com")
        await alert_rule_repo.save(rule)
        delivery_repo.failure_count_result = 5

        assert await use_case.evaluate_rule(rule.id) is False
        assert _RecordingSMTP.instances == []
        logged = await alert_notification_repo.list_by_rule(rule.id)
        assert [n.status for n in logged] == [AlertNotificationStatus.FAILED]


class TestNothingSensitiveIsLogged:
    async def test_brevo_error_reply_is_not_logged_or_returned(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        # Scenario: Brevo error reply is not logged or returned.
        echo = (
            f'{{"code":"unauthorized","message":"Key {_KEY} not found",'
            f'"to":"{_RECIPIENT}","sender":"alerts@example.com"}}'
        )
        brevo = _Brevo(401, body=echo)
        caplog.set_level(logging.DEBUG)
        with pytest.raises(EmailDeliveryError) as info:
            await TransactionalEmailSender(brevo.transport()).send(_RECIPIENT, "s", "b")
        logged = caplog.text
        assert "401" in logged  # the operator-facing status is logged
        for leaked in (_KEY, _RECIPIENT, "unauthorized", "not found"):
            assert leaked not in logged
            assert leaked not in str(info.value)

    @pytest.mark.parametrize("status", [None, 500])
    async def test_email_body_is_not_logged(
        self, status: int | None, caplog: pytest.LogCaptureFixture
    ) -> None:
        # Scenario: Email body is not logged (Brevo half; the SMTP helper logs only
        # host, port and the error class — see test_email_transport_failures.py).
        def handler(request: httpx.Request) -> httpx.Response:
            if status is None:
                raise httpx.ConnectError("connection refused")
            return httpx.Response(status)

        transport = BrevoApiMailTransport(
            SecretStr(_KEY),
            "alerts@example.com",
            http_transport=httpx.MockTransport(handler),
        )
        caplog.set_level(logging.DEBUG)
        with pytest.raises(EmailDeliveryError):
            await TransactionalEmailSender(transport).send(
                "new.member@example.com", "invite", _INVITE_LINK
            )
        for leaked in (_INVITE_LINK, "SECRET-INVITE-TOKEN", "new.member@example.com"):
            assert leaked not in caplog.text
