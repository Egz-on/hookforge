"""Parse the configured sender (`SMTP_FROM_ADDR`) into a display name and an address.

Stdlib only, so the settings validator can import it without pulling in httpx or the
mail transports. Settings use it to refuse an unusable sender at load time when the
Brevo transport is selected; the Brevo transport uses it to build the request's
`sender` object. One function, so the two can never disagree.
"""

from __future__ import annotations

from email.utils import parseaddr


def parse_sender_address(value: str) -> tuple[str, str] | None:
    """Return ``(display_name, address)``, or ``None`` when no usable address exists.

    Accepts ``alerts@example.com`` and ``Hookforge Alerts <alerts@example.com>``. The
    address must have exactly one ``@`` with non-empty local and domain parts; a
    CR/LF anywhere is refused (a sender is a header field).
    """
    if any(c in "\r\n" for c in value):
        return None
    name, address = parseaddr(value.strip())
    local, at, domain = address.partition("@")
    if not at or not local or not domain or "@" in domain:
        return None
    return name, address
