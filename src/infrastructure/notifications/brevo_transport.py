"""Brevo HTTPS-API `MailTransport` (add-brevo-api-email-transport, design D4).

For hosts that block outbound SMTP (Railway's Hobby plan blocks it for the worker),
email goes to Brevo's transactional API on port 443 instead:
``POST https://api.brevo.com/v3/smtp/email`` with the key in the ``api-key`` header and
a JSON body of exactly one sender, one recipient, the subject and the plain-text body.

Safety properties:
- The endpoint is a code constant, never a setting: no operator- or tenant-controlled
  outbound URL. (The webhook SSRF guard is for tenant URLs and is not needed here.)
- TLS verification on, redirects never followed, the environment ignored
  (``trust_env=False``: no ambient proxy or CA override), 10 s per phase.
- Only a 2xx status is success. Every failure becomes the application's client-safe
  ``EmailDeliveryError``, chained from a small summary (status code or httpx error
  class) — never the httpx exception, whose request carries the ``api-key`` header —
  and raised outside the ``except`` block so no implicit ``__context__`` holds it.
- Logs name the provider host and the status or error class only: never the key, the
  recipient, the body or Brevo's reply text (it can echo the key and addresses).

A client is created per send: each Celery task runs in its own event loop
(``asyncio.run``), so a long-lived client cannot be shared, and email volume is tiny.
"""

from __future__ import annotations

import logging

import httpx
from pydantic import SecretStr

from application.exceptions import EmailDeliveryError
from infrastructure.notifications.mail_transport import MailTransport
from infrastructure.notifications.sender_address import parse_sender_address

BREVO_SEND_URL = "https://api.brevo.com/v3/smtp/email"
_BREVO_HOST = httpx.URL(BREVO_SEND_URL).host
_TIMEOUT_SECONDS = 10.0

_logger = logging.getLogger(__name__)


class BrevoSendFailure(Exception):
    """Server-side summary of why a Brevo send failed: a status code or an error class.

    Chained as the ``__cause__`` of ``EmailDeliveryError`` for debugging; it carries no
    request, header, recipient or response text.
    """


def build_brevo_client(
    http_transport: httpx.AsyncBaseTransport | None,
) -> httpx.AsyncClient:
    """The one place the Brevo HTTP client's safety settings are decided."""
    return httpx.AsyncClient(
        timeout=httpx.Timeout(_TIMEOUT_SECONDS),
        follow_redirects=False,
        verify=True,
        trust_env=False,
        transport=http_transport,
    )


class BrevoApiMailTransport(MailTransport):
    def __init__(
        self,
        api_key: SecretStr,
        from_addr: str,
        *,
        http_transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        parsed = parse_sender_address(from_addr)
        if parsed is None:
            # Settings refuse this at load time; this guards direct construction.
            raise ValueError("SMTP_FROM_ADDR must contain an email address")
        name, address = parsed
        self._sender: dict[str, str] = {"email": address}
        if name:
            self._sender = {"name": name, "email": address}
        self._api_key = api_key
        self._http_transport = http_transport

    async def send(self, to: str, subject: str, body: str) -> None:
        payload = {
            "sender": self._sender,
            "to": [{"email": to}],
            "subject": subject,
            "textContent": body,
        }
        failure: BrevoSendFailure | None = None
        try:
            async with build_brevo_client(self._http_transport) as client:
                response = await client.post(
                    BREVO_SEND_URL,
                    headers={
                        "api-key": self._api_key.get_secret_value(),
                        "accept": "application/json",
                    },
                    json=payload,
                )
        except httpx.HTTPError as exc:
            # Connect/DNS/TLS errors, timeouts, protocol errors.
            failure = BrevoSendFailure(type(exc).__name__)
        else:
            if not response.is_success:
                failure = BrevoSendFailure(f"status {response.status_code}")
        if failure is not None:
            _logger.warning("Brevo API send via %s failed: %s", _BREVO_HOST, failure)
            raise EmailDeliveryError() from failure
