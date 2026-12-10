"""SMTP-bound `TransactionalEmailSender` (kept for the existing SMTP tests).

Production wiring no longer uses this class: `get_email_sender` builds a
`TransactionalEmailSender` over the transport chosen by `EMAIL_TRANSPORT`. It remains
so the pre-existing SMTP test suites run unmodified, which proves the SMTP path did not
change when the transport seam was introduced (add-brevo-api-email-transport, D5).
"""

from __future__ import annotations

from infrastructure.config.settings import SmtpSettings
from infrastructure.notifications.smtp_transport import SmtpMailTransport
from infrastructure.notifications.transactional_email_sender import (
    TransactionalEmailSender,
)


class SmtpEmailSender(TransactionalEmailSender):
    def __init__(self, settings: SmtpSettings) -> None:
        super().__init__(SmtpMailTransport(settings))
