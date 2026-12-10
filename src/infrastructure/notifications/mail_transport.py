"""Infrastructure-internal mail transport seam (add-brevo-api-email-transport, D2).

A `MailTransport` moves one finished plain-text email (one recipient, a subject, a
body) to a mail provider. Implementations: `SmtpMailTransport` (smtplib) and
`BrevoApiMailTransport` (Brevo's HTTPS API); `build_mail_transport` picks one from
settings. This is deliberately *not* an application port: no use case chooses a
transport, and the `EmailSender` / `NotificationSender` ports already describe what the
application relies on.

Contract for implementations:
- Raise `EmailDeliveryError` (chaining the cause) on any transport failure, and nothing
  transport-specific.
- Never log the recipient, the body or credentials.

The transport-independent checks (approved alert recipient, header line breaks) run in
the adapters *before* a transport is called, so they hold for every transport.
"""

from __future__ import annotations

from abc import ABC, abstractmethod


class MailTransport(ABC):
    @abstractmethod
    async def send(self, to: str, subject: str, body: str) -> None: ...


def reject_header_line_breaks(to: str, subject: str) -> None:
    """Header-injection / open-relay guard shared by both adapters.

    A CR/LF in a recipient or subject would smuggle extra headers (e.g. ``Bcc``) into
    the message. It is a caller bug, not a transport failure, so it stays a
    ``ValueError`` and is never translated into ``EmailDeliveryError``.
    """
    if any(c in "\r\n" for c in to) or any(c in "\r\n" for c in subject):
        raise ValueError("email header field contains a line break")
