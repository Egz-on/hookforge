"""The unhandled-500 path must carry the security headers itself.

A genuine 500 is emitted by Starlette's ServerErrorMiddleware, OUTSIDE
SecurityHeadersMiddleware, so the handler stamps the headers directly. This locks that in.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from presentation.exception_handlers import _unhandled_exception_handler

pytestmark = pytest.mark.security


async def test_unhandled_500_carries_security_headers() -> None:
    request = SimpleNamespace(method="GET", url=SimpleNamespace(path="/anything"))
    response = await _unhandled_exception_handler(request, RuntimeError("boom"))

    assert response.status_code == 500
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert response.headers["x-frame-options"] == "DENY"
    assert "default-src 'none'" in response.headers["content-security-policy"]
    assert "max-age=" in response.headers["strict-transport-security"]
