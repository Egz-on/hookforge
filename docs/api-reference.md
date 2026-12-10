# API Reference

Base URL: your Hookforge host (e.g. `http://localhost:8000`). All resource routes are
under **`/api/v1`**; the WebSocket and `/health` are not.

## Authentication

Most routes accept **either** credential:

| Scheme | Header | Use |
|---|---|---|
| API key | `Authorization: ApiKey hf_live_…` | Machine integrations |
| JWT | `Authorization: Bearer <access_token>` | Dashboards; **required** for every user-actor route |

Every route whose actor must be a *user* requires a JWT and rejects API keys with
`403`: **replaying a delivery**, the **live delivery stream**, **`/auth/me`** (an API
key has no user to report), and the whole workspace-management surface — the
[member, invitation, and audit-log routes](#workspaces-team).

### Active workspace

An API key is bound to one workspace when it is created, so it never needs a workspace
header. A JWT identifies only the *user*, so workspace-scoped routes must resolve an
active workspace: a caller with a **single** membership needs nothing (it is the
default), while a caller with **several** memberships must send `X-Workspace-Id` (a
`workspace_id` from `GET /api/v1/auth/me`) on every workspace-scoped request or get
`400`. A malformed id — or a workspace the caller isn't a member of — is `404`, never
`403`: a non-member must not learn that the workspace exists. The
[management routes](#workspaces-team) under `/workspaces/{workspace_id}/…` take their
workspace from the path instead and ignore the header.

## Errors

Every error uses a uniform envelope:

```json
{ "detail": "human-readable message", "code": "MachineReadableCode" }
```

`code` is a stable identifier — the SDKs map it to a typed exception:

| Status | Example codes | SDK exception |
|---|---|---|
| 401 | `InvalidCredentialsError`, `InvalidTokenError`, `ApiKeyInactiveError` | `AuthenticationError` |
| 403 | `UserInactiveError`, `http_403` (replay via API key) | `PermissionDeniedError` |
| 404 | `EndpointNotFoundError`, `MessageDeliveryNotFoundError` | `NotFoundError` |
| 409 | `EndpointInUseError`, `DeliveryNotReplayableError`, `DuplicateIdempotencyKeyError` | `ConflictError` |
| 413 | `RequestEntityTooLarge` | `PayloadTooLargeError` |
| 422 | `ValidationError`, `Invalid*Error`, `WeakPasswordError` | `ApiValidationError` |
| 429 | `http_429` | `RateLimitError` (carries `retry_after`) |
| 5xx | `internal_error` | `ServerError` |

---

## Auth

### `POST /api/v1/auth/register` · public · 201

Body `{email, password, workspace_name}` → `{user_id, workspace_id}` (no tokens).
Rate-limited.

=== "curl"

    ```bash
    curl -sX POST http://localhost:8000/api/v1/auth/register \
      -H 'Content-Type: application/json' \
      -d '{"email":"you@example.com","password":"a-strong-password","workspace_name":"Acme"}'
    ```

=== "Python"

    ```python
    hf.auth.register("you@example.com", "a-strong-password", "Acme")
    # -> RegisterResult(user_id=..., workspace_id=...)
    ```

=== "JavaScript"

    ```ts
    await hf.auth.register("you@example.com", "a-strong-password", "Acme");
    // -> { userId, workspaceId }
    ```

### `POST /api/v1/auth/login` · public · 200

Body `{email, password}` → `{access_token, refresh_token, token_type, expires_in}`.
Rate-limited.

=== "curl"

    ```bash
    curl -sX POST http://localhost:8000/api/v1/auth/login \
      -H 'Content-Type: application/json' \
      -d '{"email":"you@example.com","password":"a-strong-password"}'
    ```

=== "Python"

    ```python
    tokens = hf.auth.login("you@example.com", "a-strong-password")
    # tokens.access_token, tokens.refresh_token, tokens.expires_in
    ```

=== "JavaScript"

    ```ts
    const tokens = await hf.auth.login("you@example.com", "a-strong-password");
    // tokens.accessToken, tokens.refreshToken, tokens.expiresIn
    ```

### `POST /api/v1/auth/refresh` · public · 200

Body `{refresh_token}` → a new token pair. Rotation is single-use.

### `POST /api/v1/auth/logout` · public · 204

Body `{refresh_token}`. Revokes the refresh token.

### `GET /api/v1/auth/me` · JWT only · 200

The caller's own identity and **every** workspace they belong to. The access token
carries only `sub`, so this is the only way a signed-in client learns its email and
which workspaces it may put in `X-Workspace-Id`.

Takes **no** `X-Workspace-Id` header and never requires one — unlike every
workspace-scoped route, a caller with several memberships gets `200` here, not `400`.
An API key is rejected with `403` (there is no user behind it); a missing or non-access
token is `401`. `workspaces` is sorted oldest membership first and may be empty.

=== "curl"

    ```bash
    curl -s http://localhost:8000/api/v1/auth/me \
      -H "Authorization: Bearer $ACCESS_TOKEN"
    ```

```json
{
  "user_id": "95cdf546-8eb5-4164-a37c-71874a6fecde",
  "email": "you@example.com",
  "is_active": true,
  "created_at": "2026-07-25T18:17:18.585094Z",
  "last_login_at": "2026-07-25T18:17:18.585162Z",
  "workspaces": [
    {
      "workspace_id": "fa93d584-e01e-4f7a-8457-f775a59b7485",
      "name": "Acme",
      "role": "owner",
      "joined_at": "2026-07-25T18:17:18.585105Z"
    }
  ]
}
```

---

## API keys

| Method | Path | Auth | Success | Notes |
|---|---|---|---|---|
| `POST` | `/api/v1/api-keys` | ws | 201 | `raw_key` returned **once** |
| `GET` | `/api/v1/api-keys` | ws | 200 | list (no hash/raw key) |
| `DELETE` | `/api/v1/api-keys/{id}` | ws | 204 | revoke |

=== "curl"

    ```bash
    curl -sX POST http://localhost:8000/api/v1/api-keys \
      -H "Authorization: Bearer $ACCESS" -H 'Content-Type: application/json' \
      -d '{"name":"ci"}'
    ```

=== "Python"

    ```python
    created = hf.api_keys.create("ci")          # created.raw_key (once)
    keys = hf.api_keys.list()
    hf.api_keys.delete(keys[0].id)
    ```

=== "JavaScript"

    ```ts
    const created = await hf.apiKeys.create("ci"); // created.rawKey (once)
    const keys = await hf.apiKeys.list();
    await hf.apiKeys.delete(keys[0].id);
    ```

---

## Endpoints

| Method | Path | Auth | Success | Notes |
|---|---|---|---|---|
| `POST` | `/api/v1/endpoints` | ws | 201 | `secret` returned **once** |
| `GET` | `/api/v1/endpoints` · `/endpoints/{id}` | ws | 200 | read model omits `secret` |
| `PATCH` | `/api/v1/endpoints/{id}` | ws | 200 | `url` / `event_types` / `is_active` |
| `DELETE` | `/api/v1/endpoints/{id}` | ws | 204 | 409 if it has delivery history |

=== "curl"

    ```bash
    curl -sX POST http://localhost:8000/api/v1/endpoints \
      -H "Authorization: ApiKey $HF_KEY" -H 'Content-Type: application/json' \
      -d '{"url":"https://you.com/webhooks","event_types":["order.created"]}'
    ```

=== "Python"

    ```python
    ep = hf.endpoints.create("https://you.com/webhooks", event_types=["order.created"])
    print(ep.secret)  # once
    hf.endpoints.update(ep.id, is_active=False)
    hf.endpoints.delete(ep.id)
    ```

=== "JavaScript"

    ```ts
    const ep = await hf.endpoints.create("https://you.com/webhooks", ["order.created"]);
    console.log(ep.secret); // once
    await hf.endpoints.update(ep.id, { isActive: false });
    await hf.endpoints.delete(ep.id);
    ```

---

## Events

### `POST /api/v1/events/send` · ws · 202 (new) / 200 (duplicate)

Body `{event_type, payload, idempotency_key?}` → `{message_id, delivery_ids, duplicate}`.
Pass `idempotency_key` so a client retry never double-dispatches; a duplicate returns
`200` with `duplicate=true` and the original message.

=== "curl"

    ```bash
    curl -sX POST http://localhost:8000/api/v1/events/send \
      -H "Authorization: ApiKey $HF_KEY" -H 'Content-Type: application/json' \
      -d '{"event_type":"order.created","payload":{"order_id":456},"idempotency_key":"ord-456-v1"}'
    ```

=== "Python"

    ```python
    r = hf.events.send("order.created", {"order_id": 456}, idempotency_key="ord-456-v1")
    # r.message_id, r.delivery_ids, r.duplicate
    ```

=== "JavaScript"

    ```ts
    const r = await hf.events.send("order.created", { orderId: 456 }, { idempotencyKey: "ord-456-v1" });
    // r.messageId, r.deliveryIds, r.duplicate
    ```

---

## Deliveries

| Method | Path | Auth | Notes |
|---|---|---|---|
| `GET` | `/api/v1/deliveries` | ws | filters: `endpoint_id`, `status`, `since`, `until`, `limit` (1–200), `offset` |
| `GET` | `/api/v1/deliveries/{id}` · `/{id}/attempts` | ws | detail + append-only attempt log |
| `POST` | `/api/v1/deliveries/{id}/replay` | **jwt** | 202; API key → **403** |

!!! note "`status` is a durable-only filter"
    `status` accepts only `pending`, `success`, `dead_letter`. `failed` is never
    persisted, so the API rejects `?status=failed` with `422` and the SDKs reject it
    client-side. "Permanently failed" is `dead_letter`; still-retrying is `pending`.

=== "curl"

    ```bash
    curl -s "http://localhost:8000/api/v1/deliveries?status=dead_letter&limit=50" \
      -H "Authorization: ApiKey $HF_KEY"

    # Replay requires a JWT (API key -> 403):
    curl -sX POST http://localhost:8000/api/v1/deliveries/$ID/replay \
      -H "Authorization: Bearer $ACCESS"
    ```

=== "Python"

    ```python
    for d in hf.deliveries.list(status="dead_letter"):   # auto-paginates
        print(d.id, d.status)
    attempts = hf.deliveries.attempts(delivery_id)

    jwt_client = Hookforge(access_token=ACCESS, base_url="http://localhost:8000")
    jwt_client.deliveries.replay(delivery_id)            # API-key client raises early
    ```

=== "JavaScript"

    ```ts
    for await (const d of hf.deliveries.list({ status: "dead_letter" })) {
      console.log(d.id, d.status);
    }
    const attempts = await hf.deliveries.attempts(deliveryId);

    const jwt = new Hookforge({ accessToken: ACCESS, baseUrl: "http://localhost:8000" });
    await jwt.deliveries.replay(deliveryId);              // API-key client throws early
    ```

Replay **clones** the message (the `(message, endpoint)` uniqueness constraint means it
can't re-deliver the original), so it returns a **new** `delivery_id`.

---

## Analytics

| Method | Path | Auth | Returns |
|---|---|---|---|
| `GET` | `/api/v1/analytics/overview` | ws | workspace rollup (`total_events`, `success_rate`, `p50/p95_latency_ms`, …) |
| `GET` | `/api/v1/analytics/endpoints/{id}` | ws | per-endpoint (`last_failure`, `failure_reasons`) |

=== "Python"

    ```python
    overview = hf.analytics.overview()
    per_endpoint = hf.analytics.endpoint(endpoint_id)
    ```

=== "JavaScript"

    ```ts
    const overview = await hf.analytics.overview();
    const perEndpoint = await hf.analytics.endpoint(endpointId);
    ```

---

## Alerts

| Method | Path | Auth | Notes |
|---|---|---|---|
| `POST/GET/GET{id}/PATCH{id}/DELETE{id}` | `/api/v1/alert-rules` | ws | rule CRUD |
| `GET` | `/api/v1/alert-notifications` | ws | send/cooldown ledger; `limit` / `offset` |

A rule fires when an endpoint's failures reach `failure_threshold` within
`window_minutes`, notifying `destination` over `channel` (e.g. `email`).

=== "Python"

    ```python
    rule = hf.alerts.create(
        failure_threshold=5, window_minutes=10,
        channel="email", destination="ops@example.com",
    )
    for note in hf.alerts.notifications():   # auto-paginates
        print(note.status, note.sent_at)
    ```

=== "JavaScript"

    ```ts
    const rule = await hf.alerts.create({
      failureThreshold: 5, windowMinutes: 10,
      channel: "email", destination: "ops@example.com",
    });
    for await (const note of hf.alerts.notifications()) {
      console.log(note.status, note.sentAt);
    }
    ```

---

## Workspaces & team

The workspace-management surface: **JWT-only** (an API key has no user to be the actor
of an audited action, so it is rejected with `403`) and **admin-only** — roles rank
`viewer < member < admin < owner`, and every route below requires `admin` or higher.
The workspace comes from the **path**, not `X-Workspace-Id`; a caller who isn't a
member of it gets `404` (anti-enumeration), a member below `admin` gets `403`. Every
mutation is written to the audit log.

### Members

| Method | Path | Auth | Success | Notes |
|---|---|---|---|---|
| `GET` | `/api/v1/workspaces/{workspace_id}/members` | jwt (admin) | 200 | list |
| `GET` | `/api/v1/workspaces/{workspace_id}/members/{user_id}` | jwt (admin) | 200 | single member |
| `PATCH` | `/api/v1/workspaces/{workspace_id}/members/{user_id}` | jwt (admin) | 200 | body `{role}`; assigning `owner` → 409 |
| `DELETE` | `/api/v1/workspaces/{workspace_id}/members/{user_id}` | jwt (admin) | 204 | the owner can't be removed or demoted |

### Invitations

| Method | Path | Auth | Success | Notes |
|---|---|---|---|---|
| `POST` | `/api/v1/workspaces/{workspace_id}/invitations` | jwt (admin) | 201 | body `{email, role}`; the raw invite token is **never returned** — it is emailed to the invitee |
| `GET` | `/api/v1/workspaces/{workspace_id}/invitations` | jwt (admin) | 200 | list; never exposes the token |
| `DELETE` | `/api/v1/workspaces/{workspace_id}/invitations/{invitation_id}` | jwt (admin) | 204 | revoke |
| `POST` | `/api/v1/invitations/accept` | **public** | 200 | body `{token, password?}` — `password` only when the invitee has no account yet; idempotent; rate-limited |

### Audit log

| Method | Path | Auth | Success | Notes |
|---|---|---|---|---|
| `GET` | `/api/v1/workspaces/{workspace_id}/audit-logs` | jwt (admin) | 200 | newest first; filters `action`, `resource_type`, `since`, `until`, `limit` (1–200), `offset` |

---

## Health & realtime

- **`GET /health`** · public · `{"status":"ok"}`.
- **`GET /ws/deliveries?token=<access_jwt>`** — the live delivery stream. JWT only;
  no `/api/v1` prefix. Auth runs **before** the handshake is accepted: a bad token —
  or a workspace that can't be resolved — is rejected at the handshake, which clients
  observe as HTTP `403` (the server's internal close code is `4401`). Multi-workspace
  users must add `?workspace_id=<id>` — the WS twin of `X-Workspace-Id`;
  single-membership callers may omit it. The server also sends a periodic
  `{"type":"heartbeat"}` frame so an idle stream is distinguishable from a dead
  socket — clients should ignore it. Documented on the SDK realtime pages
  ([Python](sdk-python.md#realtime-stream) · [JS](sdk-javascript.md#realtime-stream))
  since OpenAPI 3.1 has no WebSocket schema.
