from __future__ import annotations

import anyio
import bcrypt

from application.ports.password_hasher import PasswordHasher

# Shared across request-scoped adapters: expensive hashing cannot occupy the event
# loop or consume the entire default worker pool.
_HASH_LIMITER = anyio.CapacityLimiter(4)

# bcrypt uses at most 72 bytes; > 72 raises ValueError (bcrypt >= 4).
# We truncate here because this is a bcrypt limit (infrastructure), not a domain rule.
_BCRYPT_MAX_BYTES = 72


class BcryptPasswordHasher(PasswordHasher):
    """Adapter implementing the PasswordHasher port with bcrypt.

    `rounds` (cost factor) is injected — the composition root passes it from Settings.
    Default 12 (OWASP >= 10). bcrypt stores the salt inside the hash.
    """

    def __init__(self, rounds: int = 12) -> None:
        self._rounds = rounds

    async def hash(self, plain: str) -> str:
        return await anyio.to_thread.run_sync(
            self._hash_sync, plain, limiter=_HASH_LIMITER
        )

    def _hash_sync(self, plain: str) -> str:
        salt = bcrypt.gensalt(rounds=self._rounds)
        return bcrypt.hashpw(self._encode(plain), salt).decode("utf-8")

    async def verify(self, plain: str, hashed: str) -> bool:
        return await anyio.to_thread.run_sync(
            bcrypt.checkpw,
            self._encode(plain),
            hashed.encode("utf-8"),
            limiter=_HASH_LIMITER,
        )

    @staticmethod
    def _encode(plain: str) -> bytes:
        return plain.encode("utf-8")[:_BCRYPT_MAX_BYTES]
