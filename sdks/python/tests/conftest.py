"""Shared test fixtures."""

import pytest

from hookforge import _transport


@pytest.fixture(autouse=True)
def _fast_sleep(monkeypatch):
    """Neutralize backoff waits and record their durations.

    Autouse so no test ever actually sleeps; request the fixture by name to assert
    the sleep durations (e.g. that a 429 ``Retry-After`` was honored).
    """
    recorded: list = []

    def record(seconds):
        recorded.append(seconds)

    async def arecord(seconds):
        recorded.append(seconds)

    monkeypatch.setattr(_transport, "_sleep", record)
    monkeypatch.setattr(_transport, "_asleep", arecord)
    return recorded
