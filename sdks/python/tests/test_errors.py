"""Error mapping: each status/code -> the right typed exception, carrying code."""

import httpx
import pytest
import respx

from hookforge import (
    APIError,
    ApiValidationError,
    AuthenticationError,
    ConflictError,
    Hookforge,
    NotFoundError,
    PayloadTooLargeError,
    PermissionDeniedError,
    RateLimitError,
    ServerError,
)

ENDPOINTS = "http://localhost:8000/api/v1/endpoints"


@pytest.mark.parametrize(
    "status,code,expected",
    [
        (401, "InvalidCredentialsError", AuthenticationError),
        (403, "UserInactiveError", PermissionDeniedError),
        (404, "EndpointNotFoundError", NotFoundError),
        (409, "DeliveryNotReplayableError", ConflictError),
        (413, "RequestEntityTooLarge", PayloadTooLargeError),
        (422, "ValidationError", ApiValidationError),
        (500, "internal_error", ServerError),
        # The two unmapped-400 server cases fall through to the generic APIError.
        (400, "MaxFailuresReachedError", APIError),
        (400, "EndpointInactiveError", APIError),
    ],
)
@respx.mock
def test_status_maps_to_exception(status, code, expected):
    respx.get(ENDPOINTS).mock(
        return_value=httpx.Response(status, json={"detail": "nope", "code": code})
    )
    with pytest.raises(expected) as exc_info:
        Hookforge(api_key="k", max_retries=0).endpoints.list()
    error = exc_info.value
    assert type(error) is expected
    assert error.code == code
    assert error.status_code == status
    assert error.detail == "nope"


@respx.mock
def test_rate_limit_carries_retry_after():
    respx.get(ENDPOINTS).mock(
        return_value=httpx.Response(
            429,
            headers={"Retry-After": "7"},
            json={"detail": "slow", "code": "http_429"},
        )
    )
    with pytest.raises(RateLimitError) as exc_info:
        Hookforge(api_key="k", max_retries=0).endpoints.list()
    assert exc_info.value.retry_after == 7.0


@respx.mock
def test_non_json_error_body_falls_back_to_http_code():
    respx.get(ENDPOINTS).mock(
        return_value=httpx.Response(502, text="<html>bad gateway</html>")
    )
    with pytest.raises(ServerError) as exc_info:
        Hookforge(api_key="k", max_retries=0).endpoints.list()
    assert exc_info.value.code == "http_502"
