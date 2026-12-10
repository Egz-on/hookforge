from __future__ import annotations
from abc import ABC, abstractmethod
from uuid import UUID

from application.dtos.auth_dtos import TokenClaims


class TokenService(ABC):
    @abstractmethod
    def create_access(self, user_id: UUID) -> str: ...

    @abstractmethod
    def create_refresh(self, user_id: UUID) -> tuple[str, str]: ...  # (token, jti)

    @abstractmethod
    def decode(
        self, token: str
    ) -> TokenClaims: ...  # raises InvalidTokenError / ExpiredTokenError
