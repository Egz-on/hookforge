# FastAPI example

Send an event and receive-and-verify a webhook with the Hookforge Python SDK.

```bash
pip install -r requirements.txt
export HOOKFORGE_API_KEY=hf_live_...          # POST /api/v1/api-keys
export HOOKFORGE_BASE_URL=http://localhost:8000
export HOOKFORGE_ENDPOINT_SECRET=whsec_...    # returned once by POST /api/v1/endpoints
uvicorn app:app --reload --port 3000
```

Until the SDK is published to PyPI, `requirements.txt` installs it from this repository
(`../../sdks/python`) — run the commands above from this directory in a full repo clone.

- `POST /send` fans an `order.created` event out to your endpoints.
- `POST /webhooks/hookforge` verifies an inbound webhook.

**The key line** is `raw = await request.body()` — the raw bytes. Verifying against
`await request.json()` would re-serialize the payload and the signature would never
match. See [Webhook Security](../../docs/webhook-security.md).
