# Python SDK

`pip install ./sdks/python` (from the repo root) — a typed client, sync **and** async,
sole runtime dependency `httpx`. Requires Python 3.9+.

!!! note
    The hookforge packages are not yet published to PyPI/npm; until the first
    release, install from this repository. Once published: `pip install hookforge`.

## Clients

```python
from hookforge import Hookforge, AsyncHookforge

hf = Hookforge(
    api_key="hf_live_...",        # or access_token="<jwt>"
    base_url="http://localhost:8000",  # defaults to http://localhost:8000
    timeout=30,
    max_retries=3,
)
```

- `Hookforge(...)` — synchronous; usable as a context manager (`with Hookforge(...) as hf:`).
- `AsyncHookforge(...)` — same surface, `await`-able; the only client exposing
  `deliveries.stream()`.
- Authenticate with **`api_key`** (machine integrations) or **`access_token`** (JWT —
  the only mode that unlocks `deliveries.replay` / `deliveries.stream()`). Passing both
  raises `ValueError`.

Every resource lives on the client: `hf.events`, `hf.endpoints`, `hf.api_keys`,
`hf.alerts`, `hf.deliveries`, `hf.analytics`, `hf.auth`.

## Resources

| Call | Returns |
|---|---|
| `events.send(event_type, payload, *, idempotency_key=None)` | `EventSendResult(message_id, delivery_ids, duplicate)` |
| `endpoints.create(url, event_types, *, secret=None)` | `EndpointCreated` (carries the one-time `secret`) |
| `endpoints.list()` / `get(id)` / `update(id, …)` / `delete(id)` | `Endpoint` / `None` |
| `api_keys.create(name, *, expires_at=None)` / `list()` / `delete(id)` | `ApiKeyCreated` (once) / `list[ApiKey]` |
| `deliveries.list(*, endpoint_id=None, status=None, since=None, until=None)` | auto-paginating `Iterator[Delivery]` |
| `deliveries.page(...)` / `get(id)` / `attempts(id)` | single page / `Delivery` / `list[DeliveryAttempt]` |
| `deliveries.replay(id)` | `ReplayResult` — **JWT only** |
| `analytics.overview()` / `endpoint(id)` | `AnalyticsOverview` / `EndpointAnalytics` |
| `alerts.create(...)` / `list()` / `get(id)` / `update(id, …)` / `delete(id)` | `AlertRule` |
| `alerts.notifications()` | auto-paginating `Iterator[AlertNotification]` |
| `auth.register/login/refresh/logout` | `RegisterResult` / `TokenPair` / `None` |

```python
result = hf.events.send("order.created", {"order_id": 456}, idempotency_key="ord-456-v1")
if result.duplicate:
    print("already sent:", result.message_id)
```

### Async

```python
import asyncio
from hookforge import AsyncHookforge

async def main():
    async with AsyncHookforge(api_key="hf_live_...") as hf:
        await hf.events.send("order.created", {"order_id": 456})
        async for delivery in hf.deliveries.list(status="dead_letter"):
            print(delivery.id)

asyncio.run(main())
```

## Errors

All errors subclass `HookforgeError`. The transport maps `(status, code)` to a type:

```python
from hookforge import NotFoundError, RateLimitError, HookforgeError

try:
    # A well-formed but absent id -> 404 NotFoundError. (A non-UUID like
    # "does-not-exist" would instead 422 as ApiValidationError.)
    hf.endpoints.get("00000000-0000-0000-0000-000000000000")
except NotFoundError as e:
    print(e.code, e.status_code, e.detail)
except RateLimitError as e:
    print("retry after", e.retry_after, "seconds")
except HookforgeError as e:
    print("something else:", e)
```

`AuthenticationError` (401), `PermissionDeniedError` (403), `NotFoundError` (404),
`ConflictError` (409), `PayloadTooLargeError` (413), `ApiValidationError` (422),
`RateLimitError` (429, `.retry_after`), `ServerError` (5xx), `TransportError` (network),
and — client-side — `AuthenticationRequiredError` (a JWT-only call on an API-key client)
and `SignatureVerificationError`. Two server codes arrive as **400**
(`MaxFailuresReachedError`, `EndpointInactiveError`) and surface as the base `APIError`
carrying `.code`.

## Retries

Idempotent requests (`GET`/`DELETE`, and `events.send` **only** with an
`idempotency_key`) retry on `429` (honoring `Retry-After`), `5xx`, and transport errors,
with exponential backoff + full jitter, bounded by `max_retries`. Un-keyed `events.send`
and `auth.*` are never retried.

## Pagination

`deliveries.list()` and `alerts.notifications()` return auto-paginating iterators over
the `limit`/`offset` routes; use `.page(...)` / `.notifications_page(...)` for a single
page. On an actively growing dataset, offset paging can skip or repeat rows — bound long
scans with `since` / `until`.

## Webhook verification

A static helper — no client or network needed:

```python
from hookforge import Webhook, SignatureVerificationError

event = Webhook.verify(raw_bytes, signature_header, secret, tolerance=300)
```

Takes the **raw body bytes**, constant-time compare, replay tolerance (default 300 s).
See [Webhook Security](webhook-security.md).

## Realtime stream

Behind an extra — `pip install './sdks/python[realtime]'` (adds `websockets`; once
published, `pip install hookforge[realtime]`) — and only on a JWT client:

```python
async with AsyncHookforge(access_token=ACCESS) as hf:
    async for event in hf.deliveries.stream():
        # {"delivery_id","endpoint_id","status","latency_ms","error"}
        print(event)
```

The stream connects to `GET /ws/deliveries?token=<access_jwt>` (no `/api/v1` prefix). A
bad/non-access token is rejected at the handshake — the client sees HTTP `403` (the
server's internal close code is `4401`) — which the SDK raises as `AuthenticationError`.
On an API-key client, `stream()` raises `AuthenticationRequiredError` before connecting.

## Selecting a workspace

For users belonging to more than one workspace, set `workspace_id` when creating
the client: `Hookforge(access_token="<access_jwt>", workspace_id="<workspace_uuid>")`. The client sends `X-Workspace-Id` on HTTP requests
and `workspace_id` on its WebSocket connection. Create a separate client for a
different workspace. API keys retain their server-enforced workspace scope.

The delivery stream skips heartbeat frames; each yielded item is a delivery update.
