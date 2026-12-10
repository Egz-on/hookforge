# Express example

Send an event and receive-and-verify a webhook with the Hookforge JS SDK.

```bash
npm install
HOOKFORGE_API_KEY=hf_live_... \
HOOKFORGE_BASE_URL=http://localhost:8000 \
HOOKFORGE_ENDPOINT_SECRET=whsec_... \
npm start
```

Until the SDK is published to npm, it installs from this repository
(`file:../../sdks/javascript`) — requires a full repo clone, and the SDK must be built
once first: `cd ../../sdks/javascript && npm install && npm run build`.

- `POST /send` fans an `order.created` event out.
- `POST /webhooks/hookforge` verifies an inbound webhook.

**The key line** is `express.raw({ type: "application/json" })` on the webhook route —
not the global `express.json()`. `verify` needs the raw bytes; parsed-then-re-serialized
JSON would break the HMAC. See [Webhook Security](../../docs/webhook-security.md).
