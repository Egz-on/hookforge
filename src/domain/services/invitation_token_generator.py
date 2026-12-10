"""InvitationTokenGenerator — domain service for minting and hashing invite tokens.

Structurally identical to ApiKeyGenerator (pure domain logic, stdlib only): it mints
a high-entropy raw token and its SHA-256 hash. The raw token travels exactly once —
inside the emailed accept link — and only the hash (`invitations.token_hash`) is
persisted. Acceptance re-hashes the presented token and looks it up by hash.
"""

from __future__ import annotations

import hashlib
import secrets

# Token shape is specific to this generator, so the knobs live with it rather than
# in the shared domain constants.
_TOKEN_PREFIX = "hf_inv_"
_ENTROPY_BYTES = 32  # secrets.token_urlsafe(32) -> ~43 url-safe characters


class InvitationTokenGenerator:
    def generate(self) -> tuple[str, str]:
        """Return a fresh ``(raw_token, token_hash)`` pair.

        ``raw_token`` carries a recognisable ``hf_inv_`` prefix (handy for secret
        scanners); ``token_hash`` is the only part that ever gets stored.
        """
        raw = f"{_TOKEN_PREFIX}{secrets.token_urlsafe(_ENTROPY_BYTES)}"
        return raw, self.hash_key(raw)

    @staticmethod
    def hash_key(raw: str) -> str:
        """SHA-256 hex digest of a raw token — used for storage and for lookup.

        Intentionally mirrors ``ApiKeyGenerator.hash_key`` (the plan's "copy, don't
        extend" template): the two are kept independent on purpose. If the at-rest
        hash scheme ever changes (e.g. a pepper, or SHA-512), **both** must change
        together — else previously-issued invitation tokens stop matching their
        stored ``token_hash`` and every accept of a valid invite fails.
        """
        return hashlib.sha256(raw.encode()).hexdigest()
