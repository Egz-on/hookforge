# JavaScript / TypeScript SDK

`npm install ./sdks/javascript` (from the repo root, after a one-time build) — a typed,
Promise-based client on native `fetch`. ESM + CJS. Runs on Node 22+, browsers, and
edge runtimes.

!!! note
    The hookforge packages are not yet published to PyPI/npm; until the first
    release, install from this repository. Build the SDK once first —
    `(cd sdks/javascript && npm install && npm run build)` — then install it.
    Once published: `npm install hookforge`.

## Client

```ts
import { Hookforge } from "hookforge";

const hf = new Hookforge({
  apiKey: "hf_live_...",          // or accessToken: "<jwt>"
  baseUrl: "http://localhost:8000", // defaults to http://localhost:8000
  timeoutMs: 30_000,
  maxRetries: 3,
});
```

Authenticate with **`apiKey`** (machine integrations) or **`accessToken`** (JWT — the
only mode that unlocks `deliveries.replay` / `deliveries.stream()`). Passing both throws.
JS is single-runtime, so there is one Promise-based client (no sync/async split).

Resources: `hf.events`, `hf.endpoints`, `hf.apiKeys`, `hf.alerts`, `hf.deliveries`,
`hf.analytics`, `hf.auth`.

!!! note "camelCase boundary"
    The API wire is snake_case (`event_type`, `message_id`, `p50_latency_ms`); the SDK
    exposes camelCase (`eventType`, `messageId`, `p50LatencyMs`) and maps at the
    transport edge.

## Resources

| Call | Resolves to |
|---|---|
| `events.send(eventType, payload, { idempotencyKey? })` | `{ messageId, deliveryIds, duplicate }` |
| `endpoints.create(url, eventTypes, { secret? })` | `EndpointCreated` (one-time `secret`) |
| `endpoints.list()` / `get(id)` / `update(id, {…})` / `delete(id)` | `Endpoint` / `void` |
| `apiKeys.create(name, { expiresAt? })` / `list()` / `delete(id)` | `ApiKeyCreated` (once) / `ApiKey[]` |
| `deliveries.list({ endpointId?, status?, since?, until?, limit? })` | `AsyncGenerator<Delivery>` |
| `deliveries.page({…})` / `get(id)` / `attempts(id)` | `Delivery[]` / `Delivery` / `DeliveryAttempt[]` |
| `deliveries.replay(id)` | `ReplayResult` — **JWT only** |
| `analytics.overview()` / `endpoint(id)` | `AnalyticsOverview` / `EndpointAnalytics` |
| `alerts.create({…})` / `list()` / `get(id)` / `update(id, {…})` / `delete(id)` | `AlertRule` |
| `alerts.notifications({ limit? })` | `AsyncGenerator<AlertNotification>` |
| `auth.register/login/refresh/logout` | `RegisterResult` / `TokenPair` / `void` |

```ts
const result = await hf.events.send(
  "order.created",
  { orderId: 456 },
  { idempotencyKey: "ord-456-v1" },
);
if (result.duplicate) console.log("already sent:", result.messageId);
```

## Errors

All errors extend `HookforgeError`:

```ts
import { NotFoundError, RateLimitError } from "hookforge";

try {
  // A well-formed but absent id -> 404 NotFoundError. (A non-UUID like
  // "does-not-exist" would instead 422 as ApiValidationError.)
  await hf.endpoints.get("00000000-0000-0000-0000-000000000000");
} catch (err) {
  if (err instanceof NotFoundError) console.log(err.code, err.statusCode, err.detail);
  else if (err instanceof RateLimitError) console.log("retry after", err.retryAfter);
  else throw err;
}
```

`AuthenticationError` (401), `PermissionDeniedError` (403), `NotFoundError` (404),
`ConflictError` (409), `PayloadTooLargeError` (413), `ApiValidationError` (422),
`RateLimitError` (429, `.retryAfter`), `ServerError` (5xx), `TransportError` (network),
plus client-side `AuthenticationRequiredError` and `SignatureVerificationError`.

## Retries & pagination

Same policy as the Python SDK: idempotent requests (`GET`/`DELETE`, and `events.send`
only with an `idempotencyKey`) retry on `429`/`5xx`/network with backoff + jitter,
bounded by `maxRetries`. `deliveries.list()` and `alerts.notifications()` are
`async *` generators; use `.page(...)` / `.notificationsPage(...)` for one page.

## Webhook verification

```ts
import { webhooks, SignatureVerificationError } from "hookforge";

const event = await webhooks.verify(rawBody, signatureHeader, secret, 300);
```

`verify` is **async** (Web Crypto's HMAC is Promise-based), which is what makes it run
unchanged in Node **and** edge runtimes. It takes the raw body (string or `Uint8Array`),
compares in constant time, and enforces the replay tolerance (default 300 s). Never ship
the secret to a browser — see [Webhook Security](webhook-security.md).

## Realtime stream

JWT client only; uses the global `WebSocket` (Node 22+, browsers, edge), or the optional
`ws` peer dependency on a runtime without one:

```ts
const hf = new Hookforge({ accessToken: ACCESS });
for await (const event of hf.deliveries.stream()) {
  // camelCase DeliveryEvent: { deliveryId, endpointId, status, latencyMs, error }
  console.log(event.endpointId, event.status);
}
```

Connects to `GET /ws/deliveries?token=<access_jwt>` (no `/api/v1` prefix). On an
API-key client, `stream()` throws `AuthenticationRequiredError` before connecting.

A bad/expired token is rejected at the WS handshake (HTTP 403). The built-in `WebSocket`
(browsers, edge, Node 22+) hides that HTTP status by spec, so it surfaces as
`TransportError`; only on a runtime without one, where the SDK falls back to the optional
`ws` peer dependency, does it surface as `AuthenticationError` (the Python SDK always
reports `AuthenticationError`).

## Selecting a workspace

For users belonging to more than one workspace, set `workspaceId` when creating
the client: `new Hookforge({ accessToken: "<access_jwt>", workspaceId: "<workspace_uuid>" })`. The client sends `X-Workspace-Id` on HTTP requests
and `workspace_id` on its WebSocket connection. Create a separate client for a
different workspace. API keys retain their server-enforced workspace scope.

The delivery stream skips heartbeat frames; each yielded item is a delivery update.
