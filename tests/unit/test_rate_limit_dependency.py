"""The auth throttle's two keys, and the body read that feeds one of them.

These are unit tests over a throwaway FastAPI app rather than additions to
`tests/integration/test_auth_flow.py`, because none of what is asserted here
needs Postgres or Redis — the limiter is a fake and the endpoint echoes. The
integration suite still owns the end-to-end 429.
"""

from __future__ import annotations

from hashlib import sha256

import pytest
from fastapi import Depends, FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import BaseModel

from application.dtos.auth_dtos import RateLimitResult
from application.ports.rate_limiter import RateLimiter
from infrastructure.config.settings import Settings, get_settings
from presentation.dependencies.providers import get_rate_limiter
from presentation.dependencies.rate_limit import rate_limit

pytestmark = pytest.mark.anyio


class RecordingLimiter(RateLimiter):
    """Records every key it is asked about and refuses the ones told to."""

    def __init__(self, deny: set[str] | None = None) -> None:
        self.seen: list[tuple[str, int]] = []
        self._deny = deny or set()

    async def check(self, key: str, limit: int, window_seconds: int) -> RateLimitResult:
        self.seen.append((key, limit))
        allowed = key not in self._deny
        return RateLimitResult(allowed=allowed, remaining=0, retry_after=30)

    def keys(self) -> list[str]:
        return [key for key, _ in self.seen]


class LoginBody(BaseModel):
    email: str
    password: str


def build_app(limiter: RateLimiter, settings: Settings) -> FastAPI:
    app = FastAPI()

    @app.post("/login", dependencies=[Depends(rate_limit("login"))])
    async def login(body: LoginBody) -> dict[str, str]:
        # Echoes what it parsed: this is the assertion that the dependency's own
        # read of the body did not consume the stream out from under it.
        return {"email": body.email, "password": body.password}

    app.dependency_overrides[get_rate_limiter] = lambda: limiter
    app.dependency_overrides[get_settings] = lambda: settings
    return app


async def post(app: FastAPI, payload: object) -> object:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://t") as client:
        return await client.post("/login", json=payload)


@pytest.fixture
def settings() -> Settings:
    return get_settings()


async def test_endpoint_still_parses_the_body_the_dependency_read(settings) -> None:
    # The whole risk of keying on the account: `_account_key` awaits
    # `request.json()` before the endpoint does. Starlette caches the bytes, so
    # the endpoint re-reads rather than hanging on a consumed stream — if that
    # ever stops being true, every auth route 422s or times out, and this is the
    # test that says so.
    limiter = RecordingLimiter()
    response = await post(
        build_app(limiter, settings), {"email": "ada@example.com", "password": "pw"}
    )

    assert response.status_code == 200
    assert response.json() == {"email": "ada@example.com", "password": "pw"}


async def test_throttles_on_the_account_and_the_ip_separately(settings) -> None:
    limiter = RecordingLimiter()
    await post(
        build_app(limiter, settings), {"email": "Ada@Example.com", "password": "pw"}
    )

    # Lower-cased, so alternating the casing cannot buy two budgets for one
    # account. The IP key is present too, at the much larger volume ceiling.
    assert limiter.keys() == [
        f"login:pair:127.0.0.1:{sha256(b'ada@example.com').hexdigest()}",
        "login:ip:127.0.0.1",
    ]

    by_key = dict(limiter.seen)
    assert (
        by_key[f"login:pair:127.0.0.1:{sha256(b'ada@example.com').hexdigest()}"]
        == settings.ratelimit.login_max
    )
    assert by_key["login:ip:127.0.0.1"] == settings.ratelimit.login_ip_max
    # The point of the split: one client's shared address must not be held to the
    # credential-guessing limit, or it locks out every user behind the same hop.
    assert settings.ratelimit.login_ip_max > settings.ratelimit.login_max


async def test_one_account_being_throttled_does_not_block_another(settings) -> None:
    # The regression this whole change exists for. Under the previous single
    # per-IP bucket, exhausting the limit with *any* email returned 429 to every
    # other user behind the same address — which, behind the BFF, is all of them.
    limiter = RecordingLimiter(
        deny={f"login:pair:127.0.0.1:{sha256(b'victim@example.com').hexdigest()}"}
    )
    app = build_app(limiter, settings)

    blocked = await post(app, {"email": "victim@example.com", "password": "pw"})
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0

    other = await post(app, {"email": "bystander@example.com", "password": "pw"})
    assert other.status_code == 200


async def test_ip_flood_cap_still_applies(settings) -> None:
    limiter = RecordingLimiter(deny={"login:ip:127.0.0.1"})
    response = await post(
        build_app(limiter, settings), {"email": "ada@example.com", "password": "pw"}
    )

    assert response.status_code == 429


async def test_unreadable_body_is_left_to_the_endpoint_but_still_ip_capped(
    settings,
) -> None:
    # A malformed body is the endpoint's 422 to report, not the throttle's 429 —
    # but skipping the account key must not skip the limiter altogether, or
    # sending rubbish would be a way around it.
    limiter = RecordingLimiter()
    response = await post(build_app(limiter, settings), ["not", "an", "object"])

    assert response.status_code == 422
    assert limiter.keys() == ["login:ip:127.0.0.1"]


async def test_same_account_at_a_different_source_has_an_independent_budget(settings):
    digest = sha256(b"victim@example.com").hexdigest()
    limiter = RecordingLimiter(deny={f"login:pair:198.51.100.1:{digest}"})
    app = build_app(limiter, settings)
    for ip, expected in [("198.51.100.1", 429), ("198.51.100.2", 200)]:
        async with AsyncClient(
            transport=ASGITransport(app=app, client=(ip, 1234)), base_url="http://t"
        ) as client:
            response = await client.post(
                "/login", json={"email": "victim@example.com", "password": "pw"}
            )
            assert response.status_code == expected
    assert all("victim@" not in key for key in limiter.keys())


class AcceptBody(BaseModel):
    token: str
    password: str | None = None


def build_accept_app(limiter: RateLimiter, settings: Settings) -> FastAPI:
    app = FastAPI()

    @app.post("/accept", dependencies=[Depends(rate_limit("invite_accept"))])
    async def accept(body: AcceptBody) -> dict[str, object]:
        return {"token": body.token, "password": body.password}

    app.dependency_overrides[get_rate_limiter] = lambda: limiter
    app.dependency_overrides[get_settings] = lambda: settings
    return app


async def post_accept(app: FastAPI, payload: object, ip: str = "127.0.0.1") -> object:
    transport = ASGITransport(app=app, client=(ip, 1234))
    async with AsyncClient(transport=transport, base_url="http://t") as client:
        return await client.post("/accept", json=payload)


class TestCapabilitySubject:
    """Invitation accept carries no address, so the account key cannot bound it.

    Accept demands the existing account's password before attaching a membership
    (the fix for the invitation identity collision). Without a subject of its own
    that proof is a password-guessing oracle against whoever already holds the
    invited address, bounded only by the shared per-IP volume cap.
    """

    async def test_token_is_throttled_and_never_appears_in_a_key(
        self, settings
    ) -> None:
        limiter = RecordingLimiter()
        await post_accept(
            build_accept_app(limiter, settings),
            {"token": "hf_inv_rawsecret", "password": "pw"},
        )

        digest = sha256(b"hf_inv_rawsecret").hexdigest()
        assert limiter.keys() == [
            f"invite_accept:cap:{digest}",
            "invite_accept:ip:127.0.0.1",
        ]
        # The raw token is a live credential: it must be bounded, and it must not
        # become a Redis key.
        assert all("hf_inv_rawsecret" not in key for key in limiter.keys())
        assert dict(limiter.seen)[f"invite_accept:cap:{digest}"] == (
            settings.ratelimit.login_max
        )

    async def test_guessing_one_invitation_is_capped_across_source_addresses(
        self, settings
    ) -> None:
        # The reason this key is NOT pair-keyed like the account one. A caller with
        # many addresses must not get a fresh password-guessing budget per address
        # against a single invitation.
        digest = sha256(b"hf_inv_target").hexdigest()
        limiter = RecordingLimiter(deny={f"invite_accept:cap:{digest}"})
        app = build_accept_app(limiter, settings)

        for ip in ("198.51.100.1", "198.51.100.2", "203.0.113.9"):
            response = await post_accept(
                app, {"token": "hf_inv_target", "password": "guess"}, ip=ip
            )
            assert response.status_code == 429
            assert int(response.headers["Retry-After"]) > 0

    async def test_a_different_invitation_keeps_its_own_budget(self, settings) -> None:
        limiter = RecordingLimiter(
            deny={f"invite_accept:cap:{sha256(b'hf_inv_burned').hexdigest()}"}
        )
        app = build_accept_app(limiter, settings)

        burned = await post_accept(app, {"token": "hf_inv_burned", "password": "pw"})
        assert burned.status_code == 429
        other = await post_accept(app, {"token": "hf_inv_other", "password": "pw"})
        assert other.status_code == 200

    async def test_endpoint_still_parses_the_body_the_dependency_read(
        self, settings
    ) -> None:
        # Same stream-consumption risk as the login route, now on a second reader.
        limiter = RecordingLimiter()
        response = await post_accept(
            build_accept_app(limiter, settings),
            {"token": "hf_inv_rawsecret", "password": "pw"},
        )

        assert response.status_code == 200
        assert response.json() == {"token": "hf_inv_rawsecret", "password": "pw"}

    async def test_a_body_with_neither_subject_is_still_ip_capped(
        self, settings
    ) -> None:
        limiter = RecordingLimiter()
        response = await post_accept(build_accept_app(limiter, settings), {"nope": 1})

        assert response.status_code == 422
        assert limiter.keys() == ["invite_accept:ip:127.0.0.1"]
