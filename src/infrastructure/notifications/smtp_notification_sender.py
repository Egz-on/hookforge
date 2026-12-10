"""SMTP-bound `EmailNotificationSender` (kept for the existing SMTP tests).

Production wiring no longer uses this class: the alert Beat task builds an
`EmailNotificationSender` over the transport chosen by `EMAIL_TRANSPORT`. It remains so
the pre-existing SMTP test suites run unmodified, which proves the SMTP path did not
change when the transport seam was introduced (add-brevo-api-email-transport, D5).
"""

from __future__ import annotations

from infrastructure.config.settings import SmtpSettings
from infrastructure.notifications.email_notification_sender import (
    EmailNotificationSender,
)
from infrastructure.notifications.smtp_transport import SmtpMailTransport


class SmtpNotificationSender(EmailNotificationSender):
    def __init__(self, settings: SmtpSettings) -> None:
        super().__init__(
            SmtpMailTransport(settings), settings.approved_alert_recipients
        )
