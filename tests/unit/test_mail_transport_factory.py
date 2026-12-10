"""Transport selection and wiring (add-brevo-api-email-transport, design D6).

`build_mail_transport` picks the transport from `EMAIL_TRANSPORT`; the alert notifier
(Beat task) and the invitation sender (API dependency) are both built over it, so one
setting per process governs both email kinds (proposal decision 1).
"""

from __future__ import annotations

from pydantic import SecretStr

from infrastructure.config.settings import EmailSettings, Settings, SmtpSettings
from infrastructure.notifications.brevo_transport import BrevoApiMailTransport
from infrastructure.notifications.email_notification_sender import (
    EmailNotificationSender,
)
from infrastructure.notifications.mail_transport_factory import (
    build_mail_transport,
    build_notification_sender,
)
from infrastructure.notifications.smtp_transport import SmtpMailTransport
from infrastructure.notifications.transactional_email_sender import (
    TransactionalEmailSender,
)
from presentation.dependencies.providers import get_email_sender


def _settings(transport: str, key: str = "") -> Settings:
    return Settings(
        email=EmailSettings(
            _env_file=None, transport=transport, brevo_api_key=SecretStr(key)
        ),
        smtp=SmtpSettings(
            _env_file=None,
            from_addr="Hookforge Alerts <alerts@example.com>",
            approved_alert_recipients=("ops@example.com",),
        ),
    )


class TestBuildMailTransport:
    def test_default_transport_is_smtp(self) -> None:
        # Scenario: Default transport is SMTP.
        assert isinstance(build_mail_transport(_settings("smtp")), SmtpMailTransport)

    def test_api_key_is_ignored_by_the_smtp_transport(self) -> None:
        # Scenario: API key is ignored by the SMTP transport.
        transport = build_mail_transport(_settings("smtp", key="xkeysib-unused"))
        assert isinstance(transport, SmtpMailTransport)

    def test_brevo_transport_is_selected(self) -> None:
        transport = build_mail_transport(_settings("brevo_api", key="xkeysib-k"))
        assert isinstance(transport, BrevoApiMailTransport)


class TestBothEmailKindsFollowTheSetting:
    def test_brevo_transport_carries_both_email_kinds(self) -> None:
        # Scenario: Brevo transport carries both email kinds.
        settings = _settings("brevo_api", key="xkeysib-k")
        notifier = build_notification_sender(settings)
        invitations = get_email_sender(settings)
        assert isinstance(notifier, EmailNotificationSender)
        assert isinstance(invitations, TransactionalEmailSender)
        assert isinstance(notifier._transport, BrevoApiMailTransport)
        assert isinstance(invitations._transport, BrevoApiMailTransport)

    def test_smtp_transport_carries_both_email_kinds(self) -> None:
        settings = _settings("smtp")
        assert isinstance(
            build_notification_sender(settings)._transport, SmtpMailTransport
        )
        assert isinstance(get_email_sender(settings)._transport, SmtpMailTransport)

    def test_notifier_uses_the_approved_alert_recipients(self) -> None:
        notifier = build_notification_sender(_settings("smtp"))
        assert notifier._approved_alert_recipients == ("ops@example.com",)
