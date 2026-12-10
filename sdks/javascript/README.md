# hookforge — JavaScript / TypeScript SDK

The official JS/TS SDK for [Hookforge](https://github.com/Egz-on/hookforge), the
self-hosted webhook delivery platform. Typed, Promise-based, native `fetch` (Node 22+,
browsers, edge), with a Web-Crypto webhook signature verifier that runs in Node **and**
edge runtimes. ESM + CJS.

```bash
# One-time: build the SDK (dist/ is not committed and there is no prepare script)
(cd sdks/javascript && npm install && npm run build)
# Then, from the repo root:
npm install ./sdks/javascript
```

The hookforge packages are not yet published to PyPI/npm; until the first release,
install from this repository. Once published: `npm install hookforge`.

## Send an event

```ts
import { Hookforge } from "hookforge";

const hf = new Hookforge({
  apiKey: "hf_live_...",
  baseUrl: "https://hooks.yourcompany.com", // defaults to http://localhost:8000
});

const result = await hf.events.send("order.created", {
  orderId: 456,
  amount: 99.99,
});
// result.messageId, result.deliveryIds, result.duplicate
```

Pass an `idempotencyKey` so a retried send never double-dispatches — and so the SDK can
safely auto-retry it on a timeout:

```ts
await hf.events.send(
  "order.created",
  { orderId: 456 },
  { idempotencyKey: "ord-456-v1" },
);
```

## Verify an inbound webhook (server-side only)

```ts
import { webhooks, SignatureVerificationError } from "hookforge";

// Express: express.raw({ type: "application/json" }) on this route — raw bytes!
app.post("/webhooks/hookforge", async (req, res) => {
  try {
    const event = await webhooks.verify(
      req.body, // raw Buffer/Uint8Array/string — never a parsed object
      req.header("x-hookforge-signature")!,
      SECRET,
    );
    // event is trusted; dedupe on its message id (delivery is at-least-once)
    res.sendStatus(200);
  } catch (err) {
    if (err instanceof SignatureVerificationError) return res.sendStatus(400);
    throw err;
  }
});
```

`verify` is async (Web Crypto). Never ship the endpoint secret to a browser.

## Iterate deliveries (async pagination)

```ts
for await (const delivery of hf.deliveries.list({ status: "dead_letter" })) {
  console.log(delivery.id, delivery.status);
}
```

## Resources & capability honesty

`events`, `endpoints`, `apiKeys`, `alerts`, `deliveries`, `analytics`, `auth`.
`deliveries.replay(id)` and `deliveries.stream()` require a JWT client
(`new Hookforge({ accessToken })`); on an API-key client they throw
`AuthenticationRequiredError` before any network call. The realtime `stream()` uses the
global `WebSocket` (Node 22+, browsers, edge); on a runtime without one, install the
optional `ws` peer dependency.

## Errors

Every API error maps to a typed class under `HookforgeError`: `AuthenticationError`
(401), `PermissionDeniedError` (403), `NotFoundError` (404), `ConflictError` (409),
`PayloadTooLargeError` (413), `ApiValidationError` (422), `RateLimitError` (429, carries
`retryAfter`), `ServerError` (5xx), and `TransportError` (network). Each carries `.code`,
`.statusCode`, and `.detail`.

> **Naming:** the API wire is snake_case (`event_type`, `message_id`); this SDK exposes
> camelCase (`eventType`, `messageId`) and maps at the transport edge.

Versioning: see [`../VERSIONING.md`](../VERSIONING.md). License: MIT.

## Multiple workspaces

For a JWT user belonging to multiple workspaces, pass `workspaceId`:

```ts
const hf = new Hookforge({ accessToken, workspaceId });
```

The client sends `X-Workspace-Id` on HTTP requests and `workspace_id` on the
WebSocket handshake. Omit it for the server's single-workspace default. API keys
remain scoped to the workspace that issued them; this option cannot widen access.
`deliveries.stream()` yields delivery updates and ignores heartbeat frames.
