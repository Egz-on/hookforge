# hookforge — Python SDK

The official Python SDK for [Hookforge](https://github.com/Egz-on/hookforge), the
self-hosted webhook delivery platform. Typed, sync **and** async, with a constant-time
webhook signature verifier. Sole runtime dependency: `httpx`.

```bash
pip install ./sdks/python                # from the repo root
pip install './sdks/python[realtime]'    # + the live delivery stream
```

The hookforge packages are not yet published to PyPI/npm; until the first release,
install from this repository. Once published: `pip install hookforge` (plus
`[realtime]` for the live delivery stream).

## Send an event

```python
from hookforge import Hookforge

hf = Hookforge(api_key="hf_live_...", base_url="https://hooks.yourcompany.com")
result = hf.events.send("order.created", {"order_id": 456, "amount": 99.99})
# result.message_id, result.delivery_ids, result.duplicate
```

`base_url` defaults to `http://localhost:8000` (the local self-hosted address); point
it at your deployment in production.

Pass an `idempotency_key` so a retried send never double-dispatches — and so the SDK
can safely auto-retry it on a timeout:

```python
hf.events.send("order.created", {"order_id": 456}, idempotency_key="ord-456-v1")
```

## Verify an inbound webhook

```python
from hookforge import Webhook, SignatureVerificationError

@app.post("/webhooks/hookforge")
async def receive(request):
    raw = await request.body()  # raw BYTES — never request.json()
    try:
        event = Webhook.verify(raw, request.headers["X-Hookforge-Signature"], SECRET)
    except SignatureVerificationError:
        return Response(status_code=400)
    # event is trusted; dedupe on its message id (delivery is at-least-once)
```

## Async

```python
from hookforge import AsyncHookforge

async with AsyncHookforge(api_key="hf_live_...") as hf:
    async for delivery in hf.deliveries.list(status="dead_letter"):
        print(delivery.id, delivery.status)
```

## Resources

`events`, `endpoints`, `api_keys`, `alerts`, `deliveries`, `analytics`, `auth`.
`deliveries.replay(...)` and `deliveries.stream()` require a JWT client
(`AsyncHookforge(access_token=...)`); on an API-key client they raise
`AuthenticationRequiredError` before any network call.

## Errors

Every API error maps to a typed exception under `HookforgeError`:
`AuthenticationError` (401), `PermissionDeniedError` (403), `NotFoundError` (404),
`ConflictError` (409), `PayloadTooLargeError` (413), `ApiValidationError` (422),
`RateLimitError` (429, carries `retry_after`), `ServerError` (5xx), and
`TransportError` (network). Each carries `.code`, `.status_code`, and `.detail`.

Versioning: see [`../VERSIONING.md`](../VERSIONING.md). License: MIT.

## Multiple workspaces

For a JWT user belonging to multiple workspaces, pass `workspace_id` to
`Hookforge` or `AsyncHookforge`:

```python
hf = AsyncHookforge(access_token=access_token, workspace_id=workspace_id)
```

The client sends `X-Workspace-Id` on HTTP requests and `workspace_id` on the
WebSocket handshake. Omit it for the server's single-workspace default. API keys
remain scoped to the workspace that issued them; this option cannot widen access.
