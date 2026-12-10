"""Hookforge + FastAPI — send an event and receive-and-verify a webhook.

Run:
    pip install -r requirements.txt
    export HOOKFORGE_API_KEY=hf_live_...        # from POST /api/v1/api-keys
    export HOOKFORGE_BASE_URL=http://localhost:8000
    export HOOKFORGE_ENDPOINT_SECRET=whsec_...  # from POST /api/v1/endpoints
    uvicorn app:app --reload --port 3000

Then register an endpoint pointing at http://<this-host>/webhooks/hookforge and send an
event with `curl -X POST localhost:3000/send`.
"""

from __future__ import annotations

import os

from fastapi import FastAPI, Request, Response

from hookforge import AsyncHookforge, SignatureVerificationError, Webhook

API_KEY = os.environ["HOOKFORGE_API_KEY"]
BASE_URL = os.environ.get("HOOKFORGE_BASE_URL", "http://localhost:8000")
ENDPOINT_SECRET = os.environ["HOOKFORGE_ENDPOINT_SECRET"]

app = FastAPI()
# Use the ASYNC client from an `async def` route — the sync client's blocking httpx
# call (and its time.sleep retry backoff) would otherwise stall the whole event loop.
hf = AsyncHookforge(api_key=API_KEY, base_url=BASE_URL)


@app.post("/send")
async def send() -> dict[str, object]:
    """Fan an event out to your registered endpoints."""
    result = await hf.events.send(
        "order.created",
        {"order_id": 456, "amount": 99.99},
        idempotency_key="ord-456-v1",
    )
    return {
        "message_id": result.message_id,
        "delivery_ids": result.delivery_ids,
        "duplicate": result.duplicate,
    }


@app.post("/webhooks/hookforge")
async def receive(request: Request) -> Response:
    """Receive a webhook Hookforge sent, and verify its signature."""
    # RAW bytes — never `await request.json()` (re-serialization breaks the HMAC).
    raw = await request.body()
    signature = request.headers.get("X-Hookforge-Signature", "")
    try:
        event = Webhook.verify(raw, signature, ENDPOINT_SECRET)
    except SignatureVerificationError:
        return Response(status_code=400)  # forged or replayed — reject

    # `event` is trusted. Delivery is at-least-once, so dedupe before acting.
    print("verified event:", event)
    return Response(status_code=200)
