"""Unit tests for the PyJWT token service adapter."""

from __future__ import annotations

import base64
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import jwt
import pytest

from application.exceptions import ExpiredTokenError, InvalidTokenError
from infrastructure.security.jwt_token_service import JwtTokenService

_SECRET = "unit-test-secret-key-at-least-32-bytes-long"


def _service(access_ttl: int = 900, refresh_ttl: int = 604800) -> JwtTokenService:
    return JwtTokenService(
        secret=_SECRET,
        algorithm="HS256",
        access_ttl=access_ttl,
        refresh_ttl=refresh_ttl,
    )


def test_access_token_round_trip() -> None:
    svc = _service()
    uid = uuid4()
    claims = svc.decode(svc.create_access(uid))
    assert claims.user_id == uid
    assert claims.token_type == "access"


def test_refresh_token_returns_matching_jti() -> None:
    svc = _service()
    uid = uuid4()
    token, jti = svc.create_refresh(uid)
    claims = svc.decode(token)
    assert claims.token_type == "refresh"
    assert claims.jti == jti
    assert claims.user_id == uid


def test_expired_token_raises_expired_error() -> None:
    svc = _service(access_ttl=-10)  # already expired on creation
    with pytest.raises(ExpiredTokenError):
        svc.decode(svc.create_access(uuid4()))


def test_tampered_token_raises_invalid_error() -> None:
    svc = _service()
    token = svc.create_access(uuid4())
    with pytest.raises(InvalidTokenError):
        svc.decode(token + "tampered")


def test_wrong_secret_raises_invalid_error() -> None:
    token = _service().create_access(uuid4())
    other = JwtTokenService(
        secret="a-completely-different-secret-key-value",
        algorithm="HS256",
        access_ttl=900,
        refresh_ttl=604800,
    )
    with pytest.raises(InvalidTokenError):
        other.decode(token)


def test_garbage_input_raises_invalid_error() -> None:
    with pytest.raises(InvalidTokenError):
        _service().decode("not-a-jwt")


def test_deeply_nested_untrusted_header_is_rejected_as_invalid_token() -> None:
    # Refresh tokens arrive in a JSON body. PyJWT 2.13 leaked RecursionError
    # while decoding this unsigned header before verifying the signature.
    header = base64.urlsafe_b64encode(b"[" * 200_000).rstrip(b"=")
    token = (header + b".e30.eA").decode("ascii")
    with pytest.raises(InvalidTokenError):
        _service().decode(token)


def test_sub_claim_is_encoded_as_string() -> None:
    # PyJWT >= 2.10 rejects a non-string `sub`; the service must stringify the UUID.
    uid = uuid4()
    payload = jwt.decode(_service().create_access(uid), _SECRET, algorithms=["HS256"])
    assert isinstance(payload["sub"], str)
    assert payload["sub"] == str(uid)


def test_token_with_non_uuid_sub_is_rejected() -> None:
    now = datetime.now(UTC)
    forged = jwt.encode(
        {
            "sub": "not-a-uuid",
            "jti": "x",
            "type": "access",
            "iat": now,
            "exp": now + timedelta(minutes=5),
        },
        _SECRET,
        algorithm="HS256",
    )
    with pytest.raises(InvalidTokenError):
        _service().decode(forged)
