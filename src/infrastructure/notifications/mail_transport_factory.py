"""Choose the mail transport once from settings (add-brevo-api-email-transport, D6).

`EMAIL_TRANSPORT` governs every email a process sends: the alert notifier built here
for the Beat task and the invitation sender built by the API's `get_email_sender` both
sit on `build_mail_transport(settings)`.
"""

from __future__ import annotations

from infrastructure.config.settings import Settings
from infrastructure.notifications.brevo_transport import BrevoApiMailTransport
from infrastructure.notifications.email_notification_sender import (
    EmailNotificationSender,
)
from infrastructure.notifications.mail_transport import MailTransport
from infrastructure.notifications.smtp_transport import SmtpMailTransport


def build_mail_transport(settings: Settings) -> MailTransport:
    if settings.email.transport == "brevo_api":
        return BrevoApiMailTransport(
            settings.email.brevo_api_key, settings.smtp.from_addr
        )
    return SmtpMailTransport(settings.smtp)


def build_notification_sender(settings: Settings) -> EmailNotificationSender:
    """The alert notifier the Beat task uses (stateless — reused per rule)."""
    return EmailNotificationSender(
        build_mail_transport(settings), settings.smtp.approved_alert_recipients
    )
