"""PyJWT adapter for the `TokenService` port.

Anti-corruption boundary: PyJWT errors are caught here and translated into
application-layer token exceptions. No `jwt.*` type leaks upward.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import jwt

from application.dtos.auth_dtos import TokenClaims
from application.exceptions import ExpiredTokenError, InvalidTokenError
from application.ports.token_service import TokenService


class JwtTokenService(TokenService):
    """Signs and verifies HS256 JWTs. Claims: sub, jti, type, iat, exp."""

    def __init__(
        self,
        secret: str,
        algorithm: str,
        access_ttl: int,
        refresh_ttl: int,
    ) -> None:
        self._secret = secret
        self._algorithm = algorithm
        self._access_ttl = access_ttl
        self._refresh_ttl = refresh_ttl

    def create_access(self, user_id: UUID) -> str:
        return self._encode(user_id, token_type="access", ttl=self._access_ttl)[0]

    def create_refresh(self, user_id: UUID) -> tuple[str, str]:
        return self._encode(user_id, token_type="refresh", ttl=self._refresh_ttl)

    def decode(self, token: str) -> TokenClaims:
        try:
            payload = jwt.decode(token, self._secret, algorithms=[self._algorithm])
        except jwt.ExpiredSignatureError as e:  # subclass — must be caught first
            raise ExpiredTokenError() from e
        except jwt.InvalidTokenError as e:  # signature / format / claims
            raise InvalidTokenError() from e

        try:
            return TokenClaims(
                user_id=UUID(payload["sub"]),
                jti=payload["jti"],
                token_type=payload["type"],
                expires_at=datetime.fromtimestamp(payload["exp"], UTC),
                issued_at=datetime.fromtimestamp(payload["iat"], UTC),
            )
        except (KeyError, ValueError) as e:
            raise InvalidTokenError("Malformed token claims") from e

    def _encode(self, user_id: UUID, *, token_type: str, ttl: int) -> tuple[str, str]:
        now = datetime.now(UTC)
        jti = str(uuid4())
        claims = {
            "sub": str(user_id),  # PyJWT >= 2.10 rejects a non-str `sub`
            "jti": jti,
            "type": token_type,
            "iat": now,
            "exp": now + timedelta(seconds=ttl),
        }
        token = jwt.encode(claims, self._secret, algorithm=self._algorithm)
        return token, jti
