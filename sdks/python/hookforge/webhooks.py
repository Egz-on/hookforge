"""Webhook signature verification — the single highest-value DX feature.

Reproduces the server's Phase-3 scheme byte-for-byte (faza3 § Signature scheme):

    X-Hookforge-Signature: t=<unix_ts>,v1=<hex_hmac_sha256>

The signed content is ``f"{t}.".encode() + raw_body`` — the timestamp, a dot, then the
**raw request body bytes**. Verification recomputes the HMAC over the same bytes,
compares in constant time, and rejects timestamps outside the tolerance window.

    from hookforge import Webhook, SignatureVerificationError

    try:
        event = Webhook.verify(raw_bytes, signature_header, endpoint_secret)
    except SignatureVerificationError:
        ...  # reject: forged or replayed

> Pass the **raw** body bytes, never a re-serialized dict — re-serialization changes
> key order/whitespace and the HMAC will never match (faza5 § In-depth D).
> Delivery is at-least-once, so dedupe on the message id before acting on ``event``.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from typing import Any, Optional, Union

from hookforge.errors import SignatureVerificationError

_DEFAULT_TOLERANCE = 300


def _now() -> int:
    """Current unix time (indirection so tests can pin it)."""
    return int(time.time())


def _parse_header(header: str) -> tuple[str, str]:
    """Extract ``t`` and ``v1`` from the signature header, or raise."""
    parts: dict[str, str] = {}
    for segment in header.split(","):
        key, sep, value = segment.strip().partition("=")
        if sep != "=":
            raise SignatureVerificationError("malformed signature header")
        parts[key.strip()] = value.strip()
    timestamp = parts.get("t")
    signature = parts.get("v1")
    if not timestamp or not signature:
        raise SignatureVerificationError("signature header missing 't' or 'v1'")
    return timestamp, signature


def verify(
    payload: Union[bytes, str],
    header: str,
    secret: str,
    tolerance: Optional[int] = _DEFAULT_TOLERANCE,
) -> Any:
    """Verify a webhook signature and return the parsed JSON payload.

    Args:
        payload: the raw request body (bytes preferred; a str is UTF-8 encoded).
        header: the ``X-Hookforge-Signature`` header value.
        secret: the endpoint signing secret.
        tolerance: max allowed clock skew in seconds (default 300). Pass ``None`` to
            skip the timestamp check.

    Raises:
        SignatureVerificationError: bad/malformed signature or a stale timestamp.
    """
    # An empty/None secret must fail closed: hmac.new(b"", ...) computes a perfectly
    # valid (attacker-computable) digest, so without this guard a misconfigured
    # receiver — e.g. ``os.environ.get("...", "")`` — would silently accept forged
    # webhooks. Raise the documented error so ``except SignatureVerificationError`` fires.
    if not secret:
        raise SignatureVerificationError("signing secret is empty")

    body = payload.encode("utf-8") if isinstance(payload, str) else payload
    timestamp, signature = _parse_header(header)

    # Recompute over the exact signed bytes: `f"{t}.".encode() + body`, using the
    # timestamp string AS RECEIVED (that is what was signed).
    signed_content = (timestamp + ".").encode("utf-8") + body
    expected = hmac.new(
        secret.encode("utf-8"), signed_content, hashlib.sha256
    ).hexdigest()
    # Compare as bytes: hmac.compare_digest raises TypeError on a non-ASCII str, so a
    # hostile header (e.g. a non-hex v1) must fail closed as a mismatch, not crash the
    # receiver with an exception type the documented `except` won't catch.
    if not hmac.compare_digest(expected.encode("ascii"), signature.encode("utf-8")):
        raise SignatureVerificationError("signature mismatch")

    if tolerance is not None:
        try:
            sent_at = int(timestamp)
        except ValueError as exc:
            raise SignatureVerificationError("invalid timestamp") from exc
        if abs(_now() - sent_at) > tolerance:
            raise SignatureVerificationError("timestamp outside tolerance window")

    return json.loads(body)


class Webhook:
    """Namespace for the verification helper (mirrors the plan's ``Webhook.verify``)."""

    @staticmethod
    def verify(
        payload: Union[bytes, str],
        header: str,
        secret: str,
        tolerance: Optional[int] = _DEFAULT_TOLERANCE,
    ) -> Any:
        """See :func:`hookforge.webhooks.verify`."""
        return verify(payload, header, secret, tolerance)
