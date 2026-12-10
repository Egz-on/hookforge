"""Redis adapter for the `RefreshTokenStore` port.

Key scheme:
  - `refresh:{jti}`         -> str(user_id)   (with TTL = token lifetime)
  - `user_refresh:{user_id}` -> set of {jti}  (secondary index for revoke_all)
"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

import redis.asyncio as redis

from application.ports.refresh_token_store import RefreshTokenStore

# Every mutation includes the user index in the same Redis operation. A separate
# GETDEL/SET, or SMEMBERS followed by a transaction, leaves a race where replay
# revocation misses a newly rotated token. These scripts serialize those actions.
_STORE_LUA = """
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3])
redis.call('SADD', KEYS[2], ARGV[2])
if redis.call('TTL', KEYS[2]) < tonumber(ARGV[3]) then
    redis.call('EXPIRE', KEYS[2], ARGV[3])
end
"""

_ROTATE_LUA = """
if redis.call('GET', KEYS[1]) ~= ARGV[1] then
    return 0
end
redis.call('DEL', KEYS[1])
redis.call('SREM', KEYS[3], ARGV[2])
redis.call('SET', KEYS[2], ARGV[1], 'EX', ARGV[4])
redis.call('SADD', KEYS[3], ARGV[3])
if redis.call('TTL', KEYS[3]) < tonumber(ARGV[4]) then
    redis.call('EXPIRE', KEYS[3], ARGV[4])
end
return 1
"""

_REVOKE_LUA = """
local uid = redis.call('GET', KEYS[1])
if not uid then
    return 0
end
redis.call('DEL', KEYS[1])
redis.call('SREM', 'user_refresh:' .. uid, ARGV[1])
return 1
"""

_REVOKE_ALL_LUA = """
local jtis = redis.call('SMEMBERS', KEYS[1])
for _, jti in ipairs(jtis) do
    redis.call('DEL', 'refresh:' .. jti)
end
redis.call('DEL', KEYS[1])
"""


class RedisRefreshTokenStore(RefreshTokenStore):
    def __init__(self, client: redis.Redis) -> None:
        self._client = client

    @staticmethod
    def _key(jti: str) -> str:
        return f"refresh:{jti}"

    @staticmethod
    def _user_set(user_id: UUID | str) -> str:
        return f"user_refresh:{user_id}"

    async def store(self, jti: str, user_id: UUID, expires_at: datetime) -> None:
        ttl = int((expires_at - datetime.now(UTC)).total_seconds())
        if ttl <= 0:
            return
        await self._client.eval(
            _STORE_LUA,
            2,
            self._key(jti),
            self._user_set(user_id),
            str(user_id),
            jti,
            ttl,
        )

    async def exists(self, jti: str) -> bool:
        return await self._client.exists(self._key(jti)) == 1

    async def rotate(
        self, old_jti: str, new_jti: str, user_id: UUID, expires_at: datetime
    ) -> bool:
        ttl = int((expires_at - datetime.now(UTC)).total_seconds())
        if ttl <= 0:
            return False
        result = await self._client.eval(
            _ROTATE_LUA,
            3,
            self._key(old_jti),
            self._key(new_jti),
            self._user_set(user_id),
            str(user_id),
            old_jti,
            new_jti,
            ttl,
        )
        return result == 1

    async def revoke(self, jti: str) -> bool:
        return await self._client.eval(_REVOKE_LUA, 1, self._key(jti), jti) == 1

    async def revoke_all_for_user(self, user_id: UUID) -> None:
        await self._client.eval(_REVOKE_ALL_LUA, 1, self._user_set(user_id))
