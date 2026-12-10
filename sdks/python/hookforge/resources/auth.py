"""The ``auth`` namespace — register, login, refresh, logout.

These routes are public (no credential needed), so an ``auth`` resource works on a
client constructed without one; use it to obtain tokens, then build a JWT client.
Auth POSTs are never auto-retried (a retried login is not idempotent).
"""

from __future__ import annotations

import httpx

from hookforge._transport import _AsyncTransport, _Request, _Transport
from hookforge.models import RegisterResult, TokenPair


def _register_request(email: str, password: str, workspace_name: str) -> _Request:
    body = {"email": email, "password": password, "workspace_name": workspace_name}
    return _Request("POST", "/auth/register", json=body, idempotent=False)


def _login_request(email: str, password: str) -> _Request:
    return _Request(
        "POST",
        "/auth/login",
        json={"email": email, "password": password},
        idempotent=False,
    )


def _refresh_request(refresh_token: str) -> _Request:
    return _Request(
        "POST", "/auth/refresh", json={"refresh_token": refresh_token}, idempotent=False
    )


def _logout_request(refresh_token: str) -> _Request:
    return _Request(
        "POST", "/auth/logout", json={"refresh_token": refresh_token}, idempotent=False
    )


def _parse_tokens(response: httpx.Response) -> TokenPair:
    return TokenPair.from_wire(response.json())


class Auth:
    def __init__(self, transport: _Transport) -> None:
        self._t = transport

    def register(
        self, email: str, password: str, workspace_name: str
    ) -> RegisterResult:
        response = self._t.send(_register_request(email, password, workspace_name))
        return RegisterResult.from_wire(response.json())

    def login(self, email: str, password: str) -> TokenPair:
        return _parse_tokens(self._t.send(_login_request(email, password)))

    def refresh(self, refresh_token: str) -> TokenPair:
        return _parse_tokens(self._t.send(_refresh_request(refresh_token)))

    def logout(self, refresh_token: str) -> None:
        self._t.send(_logout_request(refresh_token))


class AsyncAuth:
    def __init__(self, transport: _AsyncTransport) -> None:
        self._t = transport

    async def register(
        self, email: str, password: str, workspace_name: str
    ) -> RegisterResult:
        response = await self._t.send(
            _register_request(email, password, workspace_name)
        )
        return RegisterResult.from_wire(response.json())

    async def login(self, email: str, password: str) -> TokenPair:
        return _parse_tokens(await self._t.send(_login_request(email, password)))

    async def refresh(self, refresh_token: str) -> TokenPair:
        return _parse_tokens(await self._t.send(_refresh_request(refresh_token)))

    async def logout(self, refresh_token: str) -> None:
        await self._t.send(_logout_request(refresh_token))
