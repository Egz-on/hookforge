#!/usr/bin/env python3
"""CI/isolated-stack smoke test. Creates a test user; never run on production.

Exercises the real Next BFF, API rewrites, Redis refresh-token rotation and
WebSocket upgrade/heartbeat. Logs no passwords, cookies, or bearer tokens.
"""

import base64
import http.client
import json
import os
import secrets
import socket
import struct
from urllib.parse import urlencode


def main() -> None:
    if os.environ.get("HOOKFORGE_SMOKE_TEST") != "1":
        raise SystemExit(
            "Only for disposable stacks; set HOOKFORGE_SMOKE_TEST=1 explicitly."
        )
    port = int(os.environ.get("FRONTEND_PORT", "3000"))
    origin = f"http://127.0.0.1:{port}"
    cookies = ""

    def request(method, path, body=None, token=None, request_origin=origin):
        nonlocal cookies
        headers = {"Origin": request_origin, "Content-Type": "application/json"}
        if cookies:
            headers["Cookie"] = cookies
        if token:
            headers["Authorization"] = "Bearer " + token
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
        connection.request(
            method, path, json.dumps(body) if body is not None else None, headers
        )
        response = connection.getresponse()
        status = response.status
        new_cookies = response.headers.get_all("Set-Cookie", [])
        if new_cookies:
            cookies = "; ".join(value.split(";", 1)[0] for value in new_cookies)
            refresh = next(
                (v for v in new_cookies if v.startswith("hf_rt=")), ""
            ).lower()
            assert (
                "httponly" in refresh
                and "path=/api/session" in refresh
                and "samesite=lax" in refresh
            )
        data = response.read()
        connection.close()
        return status, json.loads(data) if data else None

    assert request("GET", "/api/v1/auth/me")[0] == 401
    account = {
        "email": f"deploy-smoke-{secrets.token_hex(6)}@example.com",
        "password": secrets.token_urlsafe(24),
        "workspaceName": "Deployment smoke test",
    }
    assert (
        request(
            "POST",
            "/api/session/register",
            account,
            request_origin="https://wrong.example",
        )[0]
        == 403
    )
    status, grant = request("POST", "/api/session/register", account)
    assert status in (200, 201), f"register failed: HTTP {status}"
    assert "refresh_token" not in grant
    token = grant["accessToken"]
    assert request("GET", "/api/session/me", token=token)[0] == 200
    assert request("GET", "/api/v1/endpoints", token=token)[0] == 200
    assert request("POST", "/api/session/refresh")[0] == 200

    # stdlib WebSocket client: prove the real upstream responds after an idle
    # interval too, not just that a proxy returns a 101.
    with socket.create_connection(("127.0.0.1", port), timeout=30) as sock:
        path = "/ws/deliveries?" + urlencode({"token": token})
        key = base64.b64encode(secrets.token_bytes(16)).decode()
        sock.sendall(
            (
                f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n"
                "Connection: Upgrade\r\nUpgrade: websocket\r\n"
                f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n"
                f"Origin: {origin}\r\n\r\n"
            ).encode()
        )
        stream = sock.makefile("rb")
        status_line = stream.readline()
        assert b" 101 " in status_line, "WebSocket did not upgrade"
        while True:
            line = stream.readline()
            assert line, "WebSocket closed during headers"
            if line == b"\r\n":
                break
        heartbeat = False
        for _ in range(5):
            header = stream.read(2)
            assert len(header) == 2, "WebSocket closed before heartbeat"
            opcode, length = header[0] & 15, header[1] & 127
            if length == 126:
                length = struct.unpack("!H", stream.read(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", stream.read(8))[0]
            payload = stream.read(length)
            if opcode == 1 and json.loads(payload).get("type") == "heartbeat":
                heartbeat = True
                break
            if opcode == 9:
                mask = secrets.token_bytes(4)
                sock.sendall(
                    bytes([0x8A, 0x80 | len(payload)])
                    + mask
                    + bytes(value ^ mask[i % 4] for i, value in enumerate(payload))
                )
        assert heartbeat, "No real delivery-stream heartbeat"
        stream.close()

    assert request("POST", "/api/session/logout")[0] in (200, 204)
    assert request("POST", "/api/session/refresh")[0] == 401
    credentials = {"email": account["email"], "password": account["password"]}
    assert request("POST", "/api/session/login", credentials)[0] == 200
    assert request("POST", "/api/session/logout")[0] in (200, 204)
    print(
        "Real BFF register/login/refresh/logout, CSRF, API data and WebSocket heartbeat passed."
    )


if __name__ == "__main__":
    main()
