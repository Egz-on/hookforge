"""`NotificationSender` adapter for email alerts, independent of the mail transport.

Enforces the alert-channel contract (only EMAIL ships in the MVP), the operator's
approved-recipient list and the header guard at this irreversible boundary — before
any transport is touched, so they hold for SMTP, Brevo and any future transport — then
hands the message to the `MailTransport` chosen from settings. The body is passed
through verbatim from EvaluateAlertRules, which builds it from ids + counts only (never
the payload or the endpoint secret).
"""

from __future__ import annotations

from collections.abc import Collection

from application.ports.notification_sender import NotificationSender
from domain.entities.alert_rule import AlertChannel
from domain.exceptions.domain_exceptions import InvalidAlertChannelError
from domain.services.alert_recipient_policy import ensure_approved_alert_recipient
from infrastructure.notifications.mail_transport import (
    MailTransport,
    reject_header_line_breaks,
)


class EmailNotificationSender(NotificationSender):
    def __init__(
        self, transport: MailTransport, approved_alert_recipients: Collection[str]
    ) -> None:
        self._transport = transport
        self._approved_alert_recipients = approved_alert_recipients

    async def send(
        self, channel: AlertChannel, destination: str, subject: str, body: str
    ) -> None:
        if channel is not AlertChannel.EMAIL:
            # Only email ships in the MVP; a new channel is a new adapter.
            raise InvalidAlertChannelError(str(channel))
        # Enforce again at the irreversible boundary, including legacy rules and
        # recipients whose approval was removed after the rule was created.
        ensure_approved_alert_recipient(destination, self._approved_alert_recipients)
        reject_header_line_breaks(destination, subject)
        await self._transport.send(destination, subject, body)
