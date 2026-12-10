from __future__ import annotations
from abc import ABC, abstractmethod

from application.dtos.auth_dtos import RateLimitResult


class RateLimiter(ABC):
    @abstractmethod
    async def check(
        self, key: str, limit: int, window_seconds: int
    ) -> RateLimitResult: ...
