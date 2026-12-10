# Next.js example (App Router)

Two route handlers that send an event and receive-and-verify a webhook with the
Hookforge JS SDK. Drop them into a Next.js App Router project (`app/api/...`).

```
app/api/send/route.ts                      # POST /api/send
app/api/webhooks/hookforge/route.ts        # POST /api/webhooks/hookforge
```

```bash
npm install
HOOKFORGE_API_KEY=hf_live_... \
HOOKFORGE_BASE_URL=http://localhost:8000 \
HOOKFORGE_ENDPOINT_SECRET=whsec_... \
npm run dev
```

Until the SDK is published to npm, it installs from this repository
(`file:../../sdks/javascript`) — requires a full repo clone, and the SDK must be built
once first: `cd ../../sdks/javascript && npm install && npm run build`.

**The key line** is `const raw = await request.text()`. App Router route handlers don't
pre-parse the body, so `request.text()` gives the exact bytes Hookforge signed — no
`bodyParser` config needed (that's only for the legacy Pages API). Verifying
`await request.json()` would re-serialize and break the HMAC. Because `verify` uses Web
Crypto, it also runs on the Edge runtime (`export const runtime = "edge"`). See
[Webhook Security](../../docs/webhook-security.md).
