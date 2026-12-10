"""Unit tests for SmtpNotificationSender via a fake SMTP transport (no real server).

The shared `send_email_sync` helper constructs `smtplib.SMTP` and runs it off the event
loop; here we monkeypatch `smtplib.SMTP` (on the stdlib module itself, so both email
adapters see the fake) with a recording fake to assert the built message, STARTTLS,
auth, and — critically — that the body it sends is exactly what it was given (the caller
supplies ids + counts only; the adapter never adds the payload or a secret).
"""

from __future__ import annotations

import smtplib

import pytest
from pydantic import SecretStr

from domain.entities.alert_rule import AlertChannel
from domain.exceptions.domain_exceptions import UnapprovedAlertDestinationError
from infrastructure.config.settings import SmtpSettings
from infrastructure.notifications.smtp_notification_sender import SmtpNotificationSender


class _FakeSMTP:
    """Records the send sequence; behaves as smtplib.SMTP's context manager would."""

    instances: list[_FakeSMTP] = []

    def __init__(self, host: str, port: int, timeout: float | None = None) -> None:
        self.host = host
        self.port = port
        self.timeout = timeout
        self.started_tls = False
        self.login_args: tuple[str, str] | None = None
        self.sent_message: object | None = None
        _FakeSMTP.instances.append(self)

    def __enter__(self) -> _FakeSMTP:
        return self

    def __exit__(self, *exc: object) -> bool:
        return False

    def starttls(self, context: object = None) -> None:
        self.started_tls = True

    def login(self, user: str, password: str) -> None:
        self.login_args = (user, password)

    def send_message(self, message: object) -> None:
        self.sent_message = message


@pytest.fixture(autouse=True)
def _fake_smtp(monkeypatch: pytest.MonkeyPatch) -> None:
    _FakeSMTP.instances = []
    monkeypatch.setattr(smtplib, "SMTP", _FakeSMTP)


def _settings(**kw: object) -> SmtpSettings:
    defaults: dict[str, object] = {
        "host": "smtp.test",
        "port": 587,
        "username": "mailer",
        "password": SecretStr("s3cr3t"),
        "from_addr": "alerts@hookforge.test",
        "use_tls": True,
        "approved_alert_recipients": ("ops@example.com",),
    }
    defaults.update(kw)
    return SmtpSettings(**defaults)  # type: ignore[arg-type]


class TestSmtpNotificationSender:
    @pytest.mark.security
    @pytest.mark.parametrize("approved", [(), ("other@example.com",)])
    async def test_denies_unapproved_legacy_destination_before_opening_smtp(
        self, approved
    ) -> None:
        sender = SmtpNotificationSender(_settings(approved_alert_recipients=approved))
        with pytest.raises(UnapprovedAlertDestinationError):
            await sender.send(AlertChannel.EMAIL, "ops@example.com", "subject", "body")
        assert _FakeSMTP.instances == []

    def test_approval_defaults_to_empty_and_normalizes_exact_addresses(self) -> None:
        assert SmtpSettings(_env_file=None).approved_alert_recipients == ()
        assert _settings(
            approved_alert_recipients=(" OPS@EXAMPLE.COM ", "ops@example.com")
        ).approved_alert_recipients == ("ops@example.com",)
        for bad in (("*@example.com",), ("example.com",), ("",)):
            with pytest.raises(ValueError):
                _settings(approved_alert_recipients=bad)

    async def test_builds_message_and_uses_starttls_and_login(self) -> None:
        sender = SmtpNotificationSender(_settings())

        await sender.send(
            AlertChannel.EMAIL, "ops@example.com", "subject-line", "rule 42: 5 failures"
        )

        assert len(_FakeSMTP.instances) == 1
        smtp = _FakeSMTP.instances[0]
        assert (smtp.host, smtp.port) == ("smtp.test", 587)
        assert smtp.started_tls is True
        assert smtp.login_args == ("mailer", "s3cr3t")

        message = smtp.sent_message
        assert message is not None
        assert message["From"] == "alerts@hookforge.test"
        assert message["To"] == "ops@example.com"
        assert message["Subject"] == "subject-line"
        # The body is passed through verbatim — the adapter adds nothing.
        assert message.get_content().strip() == "rule 42: 5 failures"

    async def test_no_login_when_username_is_empty(self) -> None:
        sender = SmtpNotificationSender(_settings(username=""))
        await sender.send(AlertChannel.EMAIL, "ops@example.com", "s", "b")
        assert _FakeSMTP.instances[0].login_args is None  # no auth attempted

    async def test_no_starttls_when_disabled(self) -> None:
        # TLS off is only allowed for an unauthenticated relay (no username); with a
        # username it would leak credentials, which the settings validator forbids.
        sender = SmtpNotificationSender(_settings(use_tls=False, username=""))
        await sender.send(AlertChannel.EMAIL, "ops@example.com", "s", "b")
        smtp = _FakeSMTP.instances[0]
        assert smtp.started_tls is False
        assert smtp.login_args is None  # no auth over an unencrypted channel

    def test_rejects_credentials_without_tls(self) -> None:
        # AUTH over an unencrypted connection would send username+password in cleartext.
        with pytest.raises(ValueError, match="unencrypted"):
            _settings(username="mailer", use_tls=False)
