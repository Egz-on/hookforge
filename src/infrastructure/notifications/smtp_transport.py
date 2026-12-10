"""SMTP `MailTransport`: today's `send_email_sync`, run off the event loop.

The SMTP path is the same code called the same way as before the transport seam
existed (`_smtp.send_email_sync` via `asyncio.to_thread`), so a slow mail server never
stalls the loop and the existing failure translation is unchanged.
"""

from __future__ import annotations

import asyncio

from infrastructure.config.settings import SmtpSettings
from infrastructure.notifications._smtp import send_email_sync
from infrastructure.notifications.mail_transport import MailTransport


class SmtpMailTransport(MailTransport):
    def __init__(self, settings: SmtpSettings) -> None:
        self._settings = settings

    async def send(self, to: str, subject: str, body: str) -> None:
        await asyncio.to_thread(send_email_sync, self._settings, to, subject, body)
