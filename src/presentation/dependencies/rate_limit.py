"""Bound auth volume by peer, and credential guesses by subject.

Three keys, because one cannot do all three jobs:

  `{bucket}:pair:{ip}:{sha256(account)}` — the credential-guessing cap, at
      `login_max`. Keyed on the (peer, account) pair rather than the account alone
      so that one caller's wrong passwords cannot spend a victim's budget and deny
      them sign-in. The trade-off is deliberate and worth naming: a caller with
      many source addresses gets `login_max` guesses per address, so this bounds a
      single source rather than a distributed one.

  `{bucket}:cap:{sha256(token)}` — the same cap for a request that redeems a
      capability instead of naming an account. Invitation accept now requires the
      existing account's password, so without this an attacker holding an invite
      token could guess that account's password at the per-IP volume rate. Keyed on
      the token alone, not pair-keyed: the token is the scarce subject, so the bound
      must hold however many addresses the caller has.

  `{bucket}:ip:{ip}` — a volume cap only, at `login_ip_max`, for the deployment
      where the peer address still means something. It must sit well above the
      others: behind the Next BFF every request arrives from the Next server, so
      this key is shared by all users and a tight value here denies sign-in to the
      whole deployment.

Both subjects are hashed before they reach Redis, so neither an address nor a live
capability token becomes a key, and neither can grow one without bound. Trusted
proxies must preserve the original peer; this code never trusts arbitrary
forwarding headers.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from hashlib import sha256

from fastapi import Depends, HTTPException, Request, status

from application.ports.rate_limiter import RateLimiter
from infrastructure.config.settings import Settings, get_settings
from presentation.dependencies.providers import get_rate_limiter


def rate_limit(bucket: str) -> Callable[..., Awaitable[None]]:
    """Build a dependency that throttles by requester/account and peer IP."""

    async def dependency(
        request: Request,
        limiter: RateLimiter = Depends(get_rate_limiter),
        settings: Settings = Depends(get_settings),
    ) -> None:
        # Socket peer IP. Behind a reverse proxy this is the proxy's address, so
        # a real deployment must run uvicorn with --proxy-headers + a trusted
        # forwarded-allow-ips list; we deliberately do NOT trust X-Forwarded-For
        # here (attacker-controlled without a trusted-proxy allow-list).
        client_ip = request.client.host if request.client else "unknown"

        # Checked first, so the tight per-account limit is what a credential
        # attack runs into. Both auth endpoints (login + register) share the login
        # throttle policy by design; the bucket only gives them independent
        # counters.
        account = await _account_key(request)
        if account is not None:
            await _enforce(
                limiter,
                key=f"{bucket}:pair:{client_ip}:{sha256(account.encode()).hexdigest()}",
                limit=settings.ratelimit.login_max,
                window_seconds=settings.ratelimit.login_window,
            )

        # A capability-redeeming body (invitation accept) carries no address, so the
        # account branch above finds nothing and only the loose per-IP volume cap
        # would apply. Accept now demands the existing account's password before it
        # attaches a membership, which makes an unbounded accept a password-guessing
        # oracle against whoever already holds the invited address. The token is the
        # right subject: it is the scarce thing, so keying on it bounds guesses
        # against one invitation however many source addresses the caller has. Not
        # pair-keyed for that reason.
        capability = await _capability_key(request)
        if capability is not None:
            await _enforce(
                limiter,
                key=f"{bucket}:cap:{sha256(capability.encode()).hexdigest()}",
                limit=settings.ratelimit.login_max,
                window_seconds=settings.ratelimit.login_window,
            )

        await _enforce(
            limiter,
            key=f"{bucket}:ip:{client_ip}",
            limit=settings.ratelimit.login_ip_max,
            window_seconds=settings.ratelimit.login_window,
        )

    return dependency


async def _enforce(
    limiter: RateLimiter, *, key: str, limit: int, window_seconds: int
) -> None:
    result = await limiter.check(key=key, limit=limit, window_seconds=window_seconds)
    if not result.allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests",
            headers={"Retry-After": str(result.retry_after)},
        )


async def _account_key(request: Request) -> str | None:
    """The email this request is trying to authenticate as, or `None`.

    Read straight off the body rather than taken as a parameter, because a
    dependency that declared the request model would bind these routes to one
    schema and duplicate the validation the endpoint already does. Starlette
    caches the body on the request, so the endpoint's own parse re-reads the same
    bytes rather than hanging on a consumed stream.

    Returns `None` for anything unreadable — a malformed body is the endpoint's
    error to report, and throttling is not the layer that should turn it into a
    different status. The IP cap below still applies, so an attacker cannot skip
    the limiter by sending rubbish.

    Lower-cased so `Ada@Example.com` and `ada@example.com` cannot be alternated to
    buy two budgets for one account; `Email` normalises the same way downstream.
    """
    body = await _json_object(request)
    if body is None:
        return None

    email = body.get("email")
    return email.strip().lower() if isinstance(email, str) and email.strip() else None


async def _capability_key(request: Request) -> str | None:
    """The capability this request is trying to redeem, or `None`.

    Only `POST /invitations/accept` carries one. Its body is `{token, password}` and
    deliberately holds no address — the route must not have to name the invitee to be
    throttled, and must not disclose which address an invite is for. So the token
    itself is the subject, and the raw value is hashed before it reaches Redis for
    the same reason the account component is: a credential must not become a key.
    """
    body = await _json_object(request)
    if body is None:
        return None

    token = body.get("token")
    return token.strip() if isinstance(token, str) and token.strip() else None


async def _json_object(request: Request) -> dict[str, object] | None:
    """The request body as a JSON object, or `None` when it is not one.

    Starlette caches the body bytes on the request, so the endpoint's own parse
    re-reads the same bytes rather than hanging on a consumed stream, and the two
    key extractors above can both call this.
    """
    try:
        body = await request.json()
    except Exception:
        return None
    return body if isinstance(body, dict) else None
