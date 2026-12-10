"""HMAC-SHA256 webhook signing — a pure application service (stdlib, no I/O).

Produces the ``X-Hookforge-Signature`` header value in the Stripe/Svix style:

    t=<unix_ts>,v1=<hex_hmac_sha256>

The signed content is ``f"{t}."`` + the raw body bytes. Binding the timestamp into
the signature is the replay protection: the receiver recomputes the HMAC over the
same ``{t}.{body}`` string, compares with ``hmac.compare_digest``, and rejects
timestamps outside its tolerance window — so an intercepted (body, header) pair
cannot be replayed later.

This is a service, not a port: no I/O, no external dependency — same reasoning as
``ApiKeyGenerator`` in the domain. It lives in application/ (not domain/) because
the signature scheme is a delivery mechanism, not a business rule.
"""

from __future__ import annotations

import hashlib
import hmac


class SignatureService:
    def sign(self, body: bytes, secret: str, timestamp: int) -> str:
        signed_content = f"{timestamp}.".encode() + body
        digest = hmac.new(secret.encode(), signed_content, hashlib.sha256).hexdigest()
        return f"t={timestamp},v1={digest}"
