"""WebSocket route auth test — the token is validated AND membership is verified
BEFORE accept().

Uses Starlette's (sync) TestClient because httpx/ASGITransport does not drive
WebSockets. The full publish->subscribe round-trip is covered at the pub/sub adapter
level in test_realtime.py; here we assert the security-critical property: a bad token,
OR a valid token that doesn't resolve to a verified membership (no membership at all,
or a foreign ?workspace_id=), is rejected at the handshake and never subscribes.
"""

from __future__ import annotations

from uuid import UUID, uuid4

import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from infrastructure.config.settings import get_settings
from infrastructure.security.jwt_token_service import JwtTokenService
from presentation.api.main import app

pytestmark = pytest.mark.integration

_WS_UNAUTHORIZED = 4401


def _access_token(user_id: UUID) -> str:
    auth = get_settings().auth
    svc = JwtTokenService(
        secret=auth.secret_key.get_secret_value(),
        algorithm=auth.algorithm,
        access_ttl=auth.access_token_ttl,
        refresh_ttl=auth.refresh_token_ttl,
    )
    return svc.create_access(user_id)


def test_invalid_token_is_rejected_before_accept() -> None:
    # TestClient runs the real lifespan; an invalid token is refused during the
    # handshake — the decode fails before any DB/Redis work, so no data is needed.
    with TestClient(app) as test_client:
        with pytest.raises(WebSocketDisconnect) as excinfo:
            with test_client.websocket_connect("/ws/deliveries?token=not-a-real-jwt"):
                pass
    assert excinfo.value.code == _WS_UNAUTHORIZED


def test_missing_token_is_rejected() -> None:
    # No ?token= at all -> FastAPI returns a 403 handshake rejection (Query required).
    with TestClient(app) as test_client:
        with pytest.raises(WebSocketDisconnect):
            with test_client.websocket_connect("/ws/deliveries"):
                pass


def test_valid_token_without_a_membership_is_rejected() -> None:
    # A well-signed access token is no longer enough: the Phase-6 route resolves+verifies
    # membership, and a user with no membership row does not subscribe. (No seeding
    # needed — the membership lookup simply finds nothing.)
    token = _access_token(uuid4())
    with TestClient(app) as test_client:
        with pytest.raises(WebSocketDisconnect) as excinfo:
            with test_client.websocket_connect(f"/ws/deliveries?token={token}"):
                pass
    assert excinfo.value.code == _WS_UNAUTHORIZED


def test_valid_token_with_a_foreign_workspace_is_rejected() -> None:
    # The cross-tenant isolation property over WebSocket: an explicit ?workspace_id=
    # the caller is not a member of is refused before accept (never subscribes).
    token = _access_token(uuid4())
    foreign_ws = uuid4()
    with TestClient(app) as test_client:
        with pytest.raises(WebSocketDisconnect) as excinfo:
            with test_client.websocket_connect(
                f"/ws/deliveries?token={token}&workspace_id={foreign_ws}"
            ):
                pass
    assert excinfo.value.code == _WS_UNAUTHORIZED
