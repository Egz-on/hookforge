"""Unit tests for the real bcrypt password hasher adapter."""

from __future__ import annotations

import pytest

from infrastructure.security.bcrypt_password_hasher import BcryptPasswordHasher


@pytest.fixture
def hasher() -> BcryptPasswordHasher:
    # Low cost factor keeps the unit test fast; the algorithm is unchanged.
    return BcryptPasswordHasher(rounds=4)


async def test_hash_differs_from_plaintext(hasher: BcryptPasswordHasher) -> None:
    hashed = await hasher.hash("correct horse battery staple")
    assert hashed != "correct horse battery staple"


async def test_verify_accepts_the_right_password(hasher: BcryptPasswordHasher) -> None:
    hashed = await hasher.hash("s3cret-password")
    assert await hasher.verify("s3cret-password", hashed) is True


async def test_verify_rejects_the_wrong_password(hasher: BcryptPasswordHasher) -> None:
    hashed = await hasher.hash("s3cret-password")
    assert await hasher.verify("wrong-password", hashed) is False


async def test_hash_is_salted_so_two_hashes_of_same_input_differ(
    hasher: BcryptPasswordHasher,
) -> None:
    assert await hasher.hash("same") != await hasher.hash("same")


async def test_passwords_sharing_first_72_bytes_are_equivalent(
    hasher: BcryptPasswordHasher,
) -> None:
    # bcrypt truncates at 72 bytes; the adapter truncates identically in hash+verify.
    base = "a" * 72
    hashed = await hasher.hash(base)
    assert await hasher.verify(base + "EXTRA-IGNORED-BYTES", hashed) is True


async def test_bcrypt_work_does_not_block_the_event_loop(hasher, monkeypatch):
    import asyncio
    import threading
    import time
    import bcrypt

    started = threading.Event()
    finished = threading.Event()

    def slow_hash(password, salt):
        started.set()
        time.sleep(0.1)
        finished.set()
        return b"hash"

    monkeypatch.setattr(bcrypt, "hashpw", slow_hash)
    task = asyncio.create_task(hasher.hash("test-password"))
    while not started.is_set():
        await asyncio.sleep(0.001)
    assert not finished.is_set()
    await asyncio.sleep(0.01)
    assert not finished.is_set(), (
        "bcrypt held the event loop instead of its worker thread"
    )
    assert await task == "hash"
