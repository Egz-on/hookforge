# Django example

A self-contained single-file Django app that sends an event and receives-and-verifies a
webhook with the Hookforge Python SDK.

```bash
pip install -r requirements.txt
export HOOKFORGE_API_KEY=hf_live_...
export HOOKFORGE_BASE_URL=http://localhost:8000
export HOOKFORGE_ENDPOINT_SECRET=whsec_...
python app.py runserver 3000
```

Until the SDK is published to PyPI, `requirements.txt` installs it from this repository
(`../../sdks/python`) — run the commands above from this directory in a full repo clone.

- `POST /send` fans an `order.created` event out.
- `POST /webhooks/hookforge` verifies an inbound webhook.

**The key line** is `raw = request.body` — the raw bytes, read before touching
`request.POST` (which would parse and consume the stream). Verifying re-serialized data
would break the HMAC. See [Webhook Security](../../docs/webhook-security.md).
