"""Signature verification: golden vector + tamper/secret/tolerance/malformed cases.

The golden vector is produced by the server's ``SignatureService`` (cross-checked in
faza5 Section B) — locking the SDK's ``verify`` to the exact server scheme.
"""

import hashlib
import hmac
import time

import pytest

from hookforge import SignatureVerificationError, Webhook
from hookforge.webhooks import verify

SECRET = "whsec_test"
# t=1700000000 over b'{"hello":"world"}' with SECRET (== server SignatureService output)
GOLDEN_HEADER = (
    "t=1700000000,v1=f592bbf3951cfc94e560eecfb5d9dd4da6b0fff2e626235f8ab4b54860925d0b"
)
GOLDEN_BODY = b'{"hello":"world"}'


def _sign(body: bytes, secret: str, timestamp: int) -> str:
    """Mirror the server's SignatureService.sign for fresh-timestamp vectors."""
    signed = (str(timestamp) + ".").encode() + body
    digest = hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()
    return f"t={timestamp},v1={digest}"


def test_golden_vector_verifies():
    # tolerance=None isolates the signature check from the (fixed, old) timestamp.
    assert Webhook.verify(GOLDEN_BODY, GOLDEN_HEADER, SECRET, tolerance=None) == {
        "hello": "world"
    }


def test_valid_recent_signature_returns_payload():
    now = int(time.time())
    body = b'{"order_id": 456}'
    assert verify(body, _sign(body, SECRET, now), SECRET) == {"order_id": 456}


def test_string_payload_is_accepted():
    now = int(time.time())
    body = '{"order_id": 456}'
    assert verify(body, _sign(body.encode(), SECRET, now), SECRET) == {"order_id": 456}


def test_tampered_body_rejected():
    now = int(time.time())
    header = _sign(b'{"amount": 1}', SECRET, now)
    with pytest.raises(SignatureVerificationError):
        verify(b'{"amount": 999}', header, SECRET)


def test_wrong_secret_rejected():
    now = int(time.time())
    body = b'{"amount": 1}'
    with pytest.raises(SignatureVerificationError):
        verify(body, _sign(body, SECRET, now), "wrong-secret")


def test_out_of_tolerance_rejected():
    old = int(time.time()) - 1000
    body = b'{"amount": 1}'
    with pytest.raises(SignatureVerificationError):
        verify(body, _sign(body, SECRET, old), SECRET, tolerance=300)


def test_within_tolerance_accepted():
    recent = int(time.time()) - 100
    body = b'{"amount": 1}'
    assert verify(body, _sign(body, SECRET, recent), SECRET, tolerance=300) == {
        "amount": 1
    }


@pytest.mark.parametrize("header", ["garbage", "t=1700000000", "v1=abc", ""])
def test_malformed_header_rejected(header):
    with pytest.raises(SignatureVerificationError):
        verify(b"{}", header, SECRET)


def test_non_ascii_signature_fails_closed_as_verification_error():
    # A hostile v1 with non-ASCII chars must raise SignatureVerificationError,
    # not an uncaught TypeError from hmac.compare_digest on str operands.
    header = "t=1700000000,v1=café" + "0" * 60
    with pytest.raises(SignatureVerificationError):
        verify(GOLDEN_BODY, header, SECRET, tolerance=None)
