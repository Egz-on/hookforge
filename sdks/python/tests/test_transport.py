"""Transport: auth header injection, User-Agent, base-url resolution, credentials."""

import httpx
import pytest
import respx

from hookforge import Hookforge

ENDPOINTS = "http://localhost:8000/api/v1/endpoints"


@respx.mock
def test_api_key_auth_header_and_user_agent():
    route = respx.get(ENDPOINTS).mock(return_value=httpx.Response(200, json=[]))
    with Hookforge(api_key="hf_live_abc") as hf:
        hf.endpoints.list()
    request = route.calls.last.request
    assert request.headers["Authorization"] == "ApiKey hf_live_abc"
    assert request.headers["User-Agent"] == "hookforge-python/0.1.0"


@respx.mock
def test_bearer_header_for_access_token():
    route = respx.get(ENDPOINTS).mock(return_value=httpx.Response(200, json=[]))
    with Hookforge(access_token="jwt-123") as hf:
        hf.endpoints.list()
    assert route.calls.last.request.headers["Authorization"] == "Bearer jwt-123"


@respx.mock
def test_no_auth_header_without_credentials():
    route = respx.post("http://localhost:8000/api/v1/auth/login").mock(
        return_value=httpx.Response(
            200,
            json={
                "access_token": "a",
                "refresh_token": "r",
                "token_type": "bearer",
                "expires_in": 900,
            },
        )
    )
    # A credential-less client is valid for the public auth routes.
    Hookforge().auth.login("e@example.com", "pw")
    assert "Authorization" not in route.calls.last.request.headers


@respx.mock
def test_base_url_override_builds_versioned_path():
    with respx.mock(base_url="https://hooks.example.test") as router:
        route = router.get("/api/v1/endpoints").mock(
            return_value=httpx.Response(200, json=[])
        )
        with Hookforge(api_key="k", base_url="https://hooks.example.test") as hf:
            hf.endpoints.list()
        assert route.called


def test_rejects_two_credentials():
    with pytest.raises(ValueError):
        Hookforge(api_key="k", access_token="j")
