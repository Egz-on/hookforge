"""Cross-SDK anti-drift: verify against the server-generated signature vectors.

The shared ``sdks/signature-vectors.json`` is produced by the server's ``SignatureService``
and consumed by BOTH SDKs. A change to the signing scheme — on the server or in either
SDK's ``verify`` — breaks this test (faza5 § Testing plan).
"""

import json
from pathlib import Path

import pytest

from hookforge import SignatureVerificationError, Webhook

_VECTORS_FILE = Path(__file__).resolve().parents[2] / "signature-vectors.json"
_VECTORS = json.loads(_VECTORS_FILE.read_text(encoding="utf-8"))["vectors"]
_VALID = [v for v in _VECTORS if v["valid"]]
_INVALID = [v for v in _VECTORS if not v["valid"]]

# Coverage floor: an empty parametrize list SKIPS (green) rather than fails, so a
# degenerate vectors file would pass vacuously. Fail loudly at collection instead.
assert len(_VALID) >= 4, f"expected >= 4 valid vectors, got {len(_VALID)}"
assert len(_INVALID) >= 3, f"expected >= 3 invalid vectors, got {len(_INVALID)}"


def _ids(vector: dict) -> str:
    return vector["description"]


@pytest.mark.parametrize("vector", _VALID, ids=_ids)
def test_valid_vector_verifies(vector: dict) -> None:
    result = Webhook.verify(
        vector["payload"], vector["header"], vector["secret"], tolerance=None
    )
    assert result == json.loads(vector["payload"])


@pytest.mark.parametrize("vector", _INVALID, ids=_ids)
def test_invalid_vector_rejected(vector: dict) -> None:
    with pytest.raises(SignatureVerificationError):
        Webhook.verify(
            vector["payload"], vector["header"], vector["secret"], tolerance=None
        )
