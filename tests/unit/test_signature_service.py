"""Unit tests for the HMAC-SHA256 SignatureService (pure, stdlib)."""

from __future__ import annotations

import hashlib
import hmac

from application.services.signature_service import SignatureService

BODY = b'{"order_id":42}'
SECRET = "whsec_test_secret"
TS = 1_752_744_000  # fixed unix timestamp


class TestSign:
    def test_header_format(self) -> None:
        header = SignatureService().sign(BODY, SECRET, TS)
        assert header.startswith(f"t={TS},v1=")
        v1 = header.split("v1=")[1]
        assert len(v1) == 64  # hex sha256
        int(v1, 16)  # valid hex — raises if not

    def test_deterministic(self) -> None:
        service = SignatureService()
        assert service.sign(BODY, SECRET, TS) == service.sign(BODY, SECRET, TS)

    def test_matches_manual_hmac_computation(self) -> None:
        # Cross-check against the documented scheme: HMAC-SHA256 over f"{t}.{body}".
        expected = hmac.new(
            SECRET.encode(), f"{TS}.".encode() + BODY, hashlib.sha256
        ).hexdigest()
        assert SignatureService().sign(BODY, SECRET, TS) == f"t={TS},v1={expected}"

    def test_body_change_changes_signature(self) -> None:
        service = SignatureService()
        assert service.sign(BODY, SECRET, TS) != service.sign(b"{}", SECRET, TS)

    def test_timestamp_change_changes_signature(self) -> None:
        # Replay protection depends on the timestamp being bound into the MAC.
        service = SignatureService()
        assert service.sign(BODY, SECRET, TS) != service.sign(BODY, SECRET, TS + 1)

    def test_secret_change_changes_signature(self) -> None:
        service = SignatureService()
        assert service.sign(BODY, SECRET, TS) != service.sign(BODY, "other", TS)
