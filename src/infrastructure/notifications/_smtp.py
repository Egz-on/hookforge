"""Shared low-level SMTP send — the one blocking smtplib call both email adapters use.

Both `SmtpNotificationSender` (alerts) and `SmtpEmailSender` (invitations) drive this
off the event loop via `asyncio.to_thread` (faza6 Decision #8: the two adapters share a
low-level helper). STARTTLS before auth; the `SecretStr` password is unwrapped only for
the `login` call and never logged. The body is passed through verbatim — the caller is
responsible for what it contains (ids/counts for alerts; the invite link for invites).

Every transport failure is translated here, once, into the application's
`EmailDeliveryError` so neither adapter leaks smtplib/socket types across the port.
"""

from __future__ import annotations

import logging
import smtplib
import ssl
from email.message import EmailMessage

from application.exceptions import EmailDeliveryError
from infrastructure.config.settings import SmtpSettings

_SMTP_TIMEOUT_SECONDS = 10.0

_logger = logging.getLogger(__name__)


def send_email_sync(settings: SmtpSettings, to: str, subject: str, body: str) -> None:
    # Header-injection / open-relay guard (the EmailSender port requires the adapter
    # to validate `to`): a CR/LF in a recipient would smuggle extra headers (e.g. Bcc).
    # The domain Email VO is permissive, so reject the vector here before it reaches a
    # header field. `subject` is a header too, so guard it likewise. A caller bug, not
    # a transport failure — deliberately outside the translation below.
    if any(c in "\r\n" for c in to) or any(c in "\r\n" for c in subject):
        raise ValueError("email header field contains a line break")

    message = EmailMessage()
    message["From"] = settings.from_addr
    message["To"] = to
    message["Subject"] = subject
    message.set_content(body)

    try:
        with smtplib.SMTP(
            settings.host, settings.port, timeout=_SMTP_TIMEOUT_SECONDS
        ) as smtp:
            if settings.use_tls:
                smtp.starttls(context=ssl.create_default_context())
            if settings.username:
                smtp.login(settings.username, settings.password.get_secret_value())
            smtp.send_message(message)
    except (smtplib.SMTPException, OSError) as exc:
        # OSError covers refused/unreachable hosts, DNS (gaierror), timeouts and TLS
        # (ssl.SSLError). Log the operator-facing facts — server and error class —
        # but not the recipient or the server's reply text (which can echo
        # addresses), and never the exception message into the client-facing error.
        _logger.warning(
            "SMTP send via %s:%s failed: %s",
            settings.host,
            settings.port,
            type(exc).__name__,
        )
        raise EmailDeliveryError() from exc
