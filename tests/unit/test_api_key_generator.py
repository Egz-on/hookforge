"""Unit tests for the ApiKeyGenerator domain service."""

from __future__ import annotations

import hashlib

from domain.services.api_key_generator import ApiKeyGenerator


def test_generate_returns_prefixed_raw_and_matching_hash() -> None:
    raw, key_hash = ApiKeyGenerator().generate()
    assert raw.startswith("hf_live_")
    assert key_hash == hashlib.sha256(raw.encode()).hexdigest()
    assert raw != key_hash


def test_generate_produces_unique_keys() -> None:
    gen = ApiKeyGenerator()
    raws = {gen.generate()[0] for _ in range(100)}
    assert len(raws) == 100


def test_hash_key_is_deterministic() -> None:
    gen = ApiKeyGenerator()
    raw, _ = gen.generate()
    assert gen.hash_key(raw) == gen.hash_key(raw)
