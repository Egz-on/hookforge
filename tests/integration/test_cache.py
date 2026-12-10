"""Integration tests for the Redis adapters against real Redis."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
import redis.asyncio as aioredis

from infrastructure.cache.redis_rate_limiter import RedisRateLimiter
from infrastructure.cache.redis_refresh_token_store import RedisRefreshTokenStore

pytestmark = pytest.mark.integration


class TestRefreshTokenStore:
    async def test_store_exists_revoke(self, redis_client: aioredis.Redis) -> None:
        store = RedisRefreshTokenStore(redis_client)
        jti, user_id = uuid4().hex, uuid4()
        await store.store(jti, user_id, datetime.now(UTC) + timedelta(seconds=60))
        assert await store.exists(jti) is True
        await store.revoke(jti)
        assert await store.exists(jti) is False

    async def test_already_expired_token_is_not_stored(
        self, redis_client: aioredis.Redis
    ) -> None:
        store = RedisRefreshTokenStore(redis_client)
        jti, user_id = uuid4().hex, uuid4()
        await store.store(jti, user_id, datetime.now(UTC) - timedelta(seconds=1))
        assert await store.exists(jti) is False

    async def test_revoke_all_for_user(self, redis_client: aioredis.Redis) -> None:
        store = RedisRefreshTokenStore(redis_client)
        user_id = uuid4()
        jtis = [uuid4().hex for _ in range(3)]
        expires_at = datetime.now(UTC) + timedelta(seconds=60)
        for jti in jtis:
            await store.store(jti, user_id, expires_at)
        await store.revoke_all_for_user(user_id)
        for jti in jtis:
            assert await store.exists(jti) is False

    @pytest.mark.security
    async def test_rotation_replaces_token_and_updates_user_index(self, redis_client):
        store = RedisRefreshTokenStore(redis_client)
        user_id, old_jti, new_jti = uuid4(), uuid4().hex, uuid4().hex
        expiry = datetime.now(UTC) + timedelta(seconds=60)
        await store.store(old_jti, user_id, expiry)
        assert await store.rotate(old_jti, new_jti, user_id, expiry)
        assert not await store.exists(old_jti)
        assert await store.exists(new_jti)
        assert await redis_client.smembers(f"user_refresh:{user_id}") == {new_jti}
        assert not await store.rotate(old_jti, uuid4().hex, user_id, expiry)

    @pytest.mark.security
    async def test_rotation_cannot_consume_another_users_token(self, redis_client):
        store = RedisRefreshTokenStore(redis_client)
        owner, stranger, old_jti, new_jti = uuid4(), uuid4(), uuid4().hex, uuid4().hex
        expiry = datetime.now(UTC) + timedelta(seconds=60)
        await store.store(old_jti, owner, expiry)
        assert not await store.rotate(old_jti, new_jti, stranger, expiry)
        assert await store.exists(old_jti)
        assert not await store.exists(new_jti)
        assert await redis_client.smembers(f"user_refresh:{owner}") == {old_jti}

    @pytest.mark.security
    async def test_concurrent_rotation_and_replay_leave_no_live_tokens(
        self, redis_client
    ):
        store = RedisRefreshTokenStore(redis_client)
        expiry = datetime.now(UTC) + timedelta(seconds=60)
        # Repeated real Redis requests, with a distinct user each time. Both
        # requests must observe a single atomic rotate; the loser revokes all.
        for _ in range(20):
            user_id, old_jti = uuid4(), uuid4().hex
            replacements = [uuid4().hex, uuid4().hex]
            await store.store(old_jti, user_id, expiry)

            async def refresh(new_jti):
                accepted = await store.rotate(old_jti, new_jti, user_id, expiry)
                if not accepted:
                    await store.revoke_all_for_user(user_id)
                return accepted

            results = await asyncio.gather(*(refresh(jti) for jti in replacements))
            assert sorted(results) == [False, True]
            assert not await store.exists(old_jti)
            assert not any([await store.exists(jti) for jti in replacements])
            assert not await redis_client.exists(f"user_refresh:{user_id}")

    @pytest.mark.security
    async def test_rotation_and_revoke_all_serialize_in_either_order(
        self, redis_client
    ):
        store = RedisRefreshTokenStore(redis_client)
        expiry = datetime.now(UTC) + timedelta(seconds=60)
        for rotation_first in (False, True):
            user_id, old_jti, new_jti = uuid4(), uuid4().hex, uuid4().hex
            await store.store(old_jti, user_id, expiry)
            rotate = store.rotate(old_jti, new_jti, user_id, expiry)
            revoke = store.revoke_all_for_user(user_id)
            await asyncio.gather(
                *((rotate, revoke) if rotation_first else (revoke, rotate))
            )
            assert not await store.exists(old_jti)
            assert not await store.exists(new_jti)
            assert not await redis_client.exists(f"user_refresh:{user_id}")

    async def test_short_token_never_shortens_revoke_all_index(self, redis_client):
        store = RedisRefreshTokenStore(redis_client)
        user_id, long_jti, short_jti = uuid4(), uuid4().hex, uuid4().hex
        await store.store(long_jti, user_id, datetime.now(UTC) + timedelta(minutes=10))
        await store.store(short_jti, user_id, datetime.now(UTC) + timedelta(seconds=10))
        assert await redis_client.ttl(f"user_refresh:{user_id}") > 500
        await store.revoke_all_for_user(user_id)
        assert not await store.exists(long_jti)
        assert not await store.exists(short_jti)


class TestRateLimiter:
    async def test_allows_up_to_limit_then_blocks(
        self, redis_client: aioredis.Redis
    ) -> None:
        limiter = RedisRateLimiter(redis_client)
        key = f"login:{uuid4().hex}"
        results = [await limiter.check(key, 3, 60) for _ in range(4)]
        assert [r.allowed for r in results] == [True, True, True, False]
        assert results[0].remaining == 2
        assert results[2].remaining == 0
        assert results[3].retry_after > 0  # denied caller always gets a positive wait

    async def test_independent_keys_do_not_interfere(
        self, redis_client: aioredis.Redis
    ) -> None:
        limiter = RedisRateLimiter(redis_client)
        first = await limiter.check(f"a:{uuid4().hex}", 1, 60)
        second = await limiter.check(f"b:{uuid4().hex}", 1, 60)
        assert first.allowed is True and second.allowed is True

    async def test_counter_resets_after_window_elapses(
        self, redis_client: aioredis.Redis
    ) -> None:
        limiter = RedisRateLimiter(redis_client)
        key = f"login:{uuid4().hex}"
        assert (await limiter.check(key, 1, 1)).allowed is True
        assert (await limiter.check(key, 1, 1)).allowed is False  # over the limit
        await asyncio.sleep(1.2)  # let the 1s fixed window expire
        assert (await limiter.check(key, 1, 1)).allowed is True  # counter reset
