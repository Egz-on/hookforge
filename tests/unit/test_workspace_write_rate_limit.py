from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from presentation.dependencies.workspace_rate_limit import workspace_write_rate_limit

pytestmark = pytest.mark.security


async def test_write_budget_is_workspace_scoped_and_reads_do_not_consume_it():
    limiter = SimpleNamespace(
        check=AsyncMock(return_value=SimpleNamespace(allowed=True))
    )
    settings = SimpleNamespace(ratelimit=SimpleNamespace(api_max=100, api_window=60))
    first, second = (
        SimpleNamespace(workspace_id=uuid4()),
        SimpleNamespace(workspace_id=uuid4()),
    )
    for context in (first, second):
        await workspace_write_rate_limit(
            Request({"type": "http", "method": "POST"}), context, limiter, settings
        )
    keys = [call.kwargs["key"] for call in limiter.check.call_args_list]
    assert keys == [
        f"api:workspace:{first.workspace_id}",
        f"api:workspace:{second.workspace_id}",
    ]
    await workspace_write_rate_limit(
        Request({"type": "http", "method": "GET"}), first, limiter, settings
    )
    assert limiter.check.await_count == 2


async def test_exhausted_workspace_budget_returns_retry_after():
    limiter = SimpleNamespace(
        check=AsyncMock(return_value=SimpleNamespace(allowed=False, retry_after=17))
    )
    settings = SimpleNamespace(ratelimit=SimpleNamespace(api_max=100, api_window=60))
    with pytest.raises(HTTPException) as caught:
        await workspace_write_rate_limit(
            Request({"type": "http", "method": "POST"}),
            SimpleNamespace(workspace_id=uuid4()),
            limiter,
            settings,
        )
    assert caught.value.status_code == 429
    assert caught.value.headers == {"Retry-After": "17"}
