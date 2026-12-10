"""ApiKeyGenerator — domain service for minting and hashing API keys.

Pure domain logic (stdlib only, no I/O): it produces a high-entropy raw key and
its SHA-256 hash. The raw key is shown to the caller exactly once; only the hash
is ever persisted. Verification at request time re-hashes the presented key and
compares it against the stored hash with `hmac.compare_digest` (in the auth
adapter, not here).
"""

from __future__ import annotations

import hashlib
import secrets

# Key shape is specific to this generator, so the knobs live with it rather than
# in the shared domain constants.
_KEY_PREFIX = "hf_live_"
_ENTROPY_BYTES = 32  # secrets.token_urlsafe(32) -> ~43 url-safe characters


class ApiKeyGenerator:
    def generate(self) -> tuple[str, str]:
        """Return a fresh ``(raw_key, key_hash)`` pair.

        ``raw_key`` carries a recognisable prefix (handy for secret scanners);
        ``key_hash`` is the only part that ever gets stored.
        """
        raw = f"{_KEY_PREFIX}{secrets.token_urlsafe(_ENTROPY_BYTES)}"
        return raw, self.hash_key(raw)

    @staticmethod
    def hash_key(raw: str) -> str:
        """SHA-256 hex digest of a raw key — used for storage and for lookup."""
        return hashlib.sha256(raw.encode()).hexdigest()
