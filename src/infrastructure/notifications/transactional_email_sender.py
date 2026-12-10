"""`EmailSender` adapter (invitation links / transactional email), transport-neutral.

Validates the header fields, then hands the message to the `MailTransport` chosen from
settings. The alert recipient approval list does not apply to invitations. The only
place the single-use invite token ever travels is inside the link the use case already
put in `body`, so this adapter neither builds nor logs it.
"""

from __future__ import annotations

from application.ports.email_sender import EmailSender
from infrastructure.notifications.mail_transport import (
    MailTransport,
    reject_header_line_breaks,
)


class TransactionalEmailSender(EmailSender):
    def __init__(self, transport: MailTransport) -> None:
        self._transport = transport

    async def send(self, to: str, subject: str, body: str) -> None:
        reject_header_line_breaks(to, subject)
        await self._transport.send(to, subject, body)
