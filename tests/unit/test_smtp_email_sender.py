"""Unit tests for SmtpEmailSender via a fake SMTP transport (no real server).

Shares the transport with SmtpNotificationSender (the `send_email_sync` helper); here
we monkeypatch `smtplib.SMTP` with a recording fake to assert the built message,
STARTTLS, auth, and that the body — which carries the invitation link — is passed
through verbatim (the adapter neither builds nor logs the token).
"""

from __future__ import annotations

import smtplib

import pytest
from pydantic import SecretStr

from infrastructure.config.settings import SmtpSettings
from infrastructure.notifications.smtp_email_sender import SmtpEmailSender


class _FakeSMTP:
    instances: list[_FakeSMTP] = []

    def __init__(self, host: str, port: int, timeout: float | None = None) -> None:
        self.host = host
        self.port = port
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
        "from_addr": "no-reply@hookforge.test",
        "use_tls": True,
    }
    defaults.update(kw)
    return SmtpSettings(**defaults)  # type: ignore[arg-type]


class TestSmtpEmailSender:
    async def test_sends_to_the_recipient_with_the_link_body_verbatim(self) -> None:
        sender = SmtpEmailSender(_settings())
        link_body = (
            "Accept your invitation:\nhttps://hookforge.example/accept?token=hf_inv_abc"
        )

        await sender.send("invitee@example.com", "You've been invited", link_body)

        assert len(_FakeSMTP.instances) == 1
        smtp = _FakeSMTP.instances[0]
        assert (smtp.host, smtp.port) == ("smtp.test", 587)
        assert smtp.started_tls is True
        assert smtp.login_args == ("mailer", "s3cr3t")
        message = smtp.sent_message
        assert message is not None
        assert message["From"] == "no-reply@hookforge.test"
        assert message["To"] == "invitee@example.com"
        assert message["Subject"] == "You've been invited"
        assert message.get_content().strip() == link_body  # link passed through as-is

    async def test_no_login_when_username_is_empty(self) -> None:
        sender = SmtpEmailSender(_settings(username=""))
        await sender.send("invitee@example.com", "s", "b")
        assert _FakeSMTP.instances[0].login_args is None

    async def test_rejects_a_recipient_with_a_line_break(self) -> None:
        # Header-injection guard: a CR/LF in `to` must be refused before it reaches a
        # header field (the domain Email VO is too permissive to catch this).
        sender = SmtpEmailSender(_settings())
        with pytest.raises(ValueError, match="line break"):
            await sender.send("victim@example.com\nBcc: attacker@evil.com", "s", "b")
        assert _FakeSMTP.instances == []  # never opened a connection
