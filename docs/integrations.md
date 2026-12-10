# Integrations

Runnable, framework-specific examples — each shows both halves of the story: **sending**
an event with the SDK and **receiving + verifying** a signed webhook, using the correct
way to read the *raw* request body for that framework (the number-one webhook bug — see
[Webhook Security](webhook-security.md)).

| Framework | SDK | Raw-body line | Example |
|---|---|---|---|
| **FastAPI** | Python | `raw = await request.body()` | [`examples/fastapi/`](https://github.com/Egz-on/hookforge/tree/main/examples/fastapi) |
| **Django** | Python | `raw = request.body` | [`examples/django/`](https://github.com/Egz-on/hookforge/tree/main/examples/django) |
| **Express** | JS | `express.raw({ type: "application/json" })` | [`examples/express/`](https://github.com/Egz-on/hookforge/tree/main/examples/express) |
| **Next.js** | JS | `await request.text()` (App Router) | [`examples/nextjs/`](https://github.com/Egz-on/hookforge/tree/main/examples/nextjs) |

Each example reads three environment variables: `HOOKFORGE_API_KEY` (from
`POST /api/v1/api-keys`), `HOOKFORGE_BASE_URL`, and `HOOKFORGE_ENDPOINT_SECRET` (returned
once by `POST /api/v1/endpoints`).

## FastAPI

```python
from fastapi import FastAPI, Request, Response
from hookforge import Hookforge, Webhook, SignatureVerificationError

app = FastAPI()
hf = Hookforge(api_key=API_KEY, base_url=BASE_URL)

@app.post("/webhooks/hookforge")
async def receive(request: Request):
    raw = await request.body()  # raw bytes — NOT request.json()
    try:
        event = Webhook.verify(raw, request.headers.get("X-Hookforge-Signature", ""), SECRET)
    except SignatureVerificationError:
        return Response(status_code=400)
    return Response(status_code=200)
```

## Django

```python
from django.http import HttpResponse
from hookforge import Webhook, SignatureVerificationError

def receive(request):
    raw = request.body  # bytes — read before touching request.POST
    try:
        event = Webhook.verify(raw, request.headers.get("X-Hookforge-Signature", ""), SECRET)
    except SignatureVerificationError:
        return HttpResponse(status=400)
    return HttpResponse(status=200)
```

## Express

```ts
import express from "express";
import { webhooks, SignatureVerificationError } from "hookforge";

// RAW body on THIS route — not the global express.json().
app.post("/webhooks/hookforge", express.raw({ type: "application/json" }), async (req, res) => {
  try {
    const event = await webhooks.verify(req.body, req.header("x-hookforge-signature") ?? "", SECRET);
    res.sendStatus(200);
  } catch (err) {
    if (err instanceof SignatureVerificationError) return res.sendStatus(400);
    throw err;
  }
});
```

## Next.js (App Router)

```ts
import { webhooks, SignatureVerificationError } from "hookforge";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const raw = await request.text(); // App Router doesn't pre-parse the body
  try {
    const event = await webhooks.verify(raw, request.headers.get("x-hookforge-signature") ?? "", SECRET);
    return new NextResponse(null, { status: 200 });
  } catch (err) {
    if (err instanceof SignatureVerificationError) return new NextResponse(null, { status: 400 });
    throw err;
  }
}
```

Because the JS `verify` uses Web Crypto, the Next.js handler also runs on the Edge
runtime (`export const runtime = "edge"`).
