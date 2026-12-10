# Quick Start

Five minutes from nothing to a signed, verified webhook. You'll run Hookforge locally,
create an API key, register an endpoint, send an event, and verify the delivery.

## 1. Run Hookforge

```bash
git clone https://github.com/Egz-on/hookforge.git
cd hookforge
cp .env.example .env          # set AUTH_SECRET_KEY (see the comment in the file)
docker compose --env-file .env -f docker/docker-compose.yml up -d
```

!!! warning
    Keep `--env-file .env`. With `-f docker/docker-compose.yml`, Compose otherwise
    reads `docker/.env` and silently falls back to the built-in default
    `AUTH_SECRET_KEY` — a value that is public in this repo, so JWTs would be forgeable.

The API is now at **`http://localhost:8000`** — interactive docs at
`http://localhost:8000/docs`, health at `http://localhost:8000/health`.
The stack also starts the web dashboard at `http://localhost:3000` (dev mode — the
first start runs `npm ci` for a few minutes, and its data views show MSW mock
fixtures; only auth goes through to the real API) and Mailpit, which catches alert
email, at `http://localhost:8025`.

## 2. Create a workspace and an API key

Register a user + workspace, log in for a JWT, then mint an API key. (You can also do
all of this from the SDKs — see the [API Reference](api-reference.md).)

```bash
# Register (returns user_id + workspace_id)
curl -sX POST http://localhost:8000/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"a-strong-password","workspace_name":"Acme"}'

# Log in (returns access_token + refresh_token)
ACCESS=$(curl -sX POST http://localhost:8000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"a-strong-password"}' | jq -r .access_token)

# Create an API key (raw_key is shown ONCE — store it)
curl -sX POST http://localhost:8000/api/v1/api-keys \
  -H "Authorization: Bearer $ACCESS" -H 'Content-Type: application/json' \
  -d '{"name":"quickstart"}'
```

Copy the `raw_key` (it starts with `hf_live_`) — you won't see it again.

## 3. Install an SDK

=== "Python"

    ```bash
    # From the repo root you cloned in step 1:
    pip install ./sdks/python
    ```

=== "JavaScript"

    ```bash
    # From the repo root you cloned in step 1 (build the SDK once, then install):
    (cd sdks/javascript && npm install && npm run build)
    npm install ./sdks/javascript
    ```

!!! note
    The hookforge packages are not yet published to PyPI/npm; until the first
    release, install from this repository. Once published: `pip install hookforge` /
    `npm install hookforge`.

## 4. Register an endpoint and send an event

The endpoint is the URL Hookforge will POST to. Creating it returns a **signing
secret** (shown once) — you'll verify inbound webhooks with it.

=== "Python"

    ```python
    from hookforge import Hookforge

    hf = Hookforge(api_key="hf_live_...", base_url="http://localhost:8000")

    endpoint = hf.endpoints.create(
        "https://your-app.example.com/webhooks/hookforge",
        event_types=["order.created"],
    )
    print("save this secret:", endpoint.secret)

    result = hf.events.send("order.created", {"order_id": 456, "amount": 99.99})
    print(result.message_id, result.delivery_ids, result.duplicate)
    ```

=== "JavaScript"

    ```ts
    import { Hookforge } from "hookforge";

    const hf = new Hookforge({ apiKey: "hf_live_...", baseUrl: "http://localhost:8000" });

    const endpoint = await hf.endpoints.create(
      "https://your-app.example.com/webhooks/hookforge",
      ["order.created"],
    );
    console.log("save this secret:", endpoint.secret);

    const result = await hf.events.send("order.created", { orderId: 456, amount: 99.99 });
    console.log(result.messageId, result.deliveryIds, result.duplicate);
    ```

## 5. Receive and verify the webhook

Hookforge POSTs the event to your endpoint with an `X-Hookforge-Signature` header.
**Verify it against the raw request body** — never a re-parsed object (see
[Webhook Security](webhook-security.md)).

=== "Python (FastAPI)"

    ```python
    from fastapi import FastAPI, Request, Response
    from hookforge import Webhook, SignatureVerificationError

    app = FastAPI()
    SECRET = "whsec_..."  # the endpoint.secret from step 4

    @app.post("/webhooks/hookforge")
    async def receive(request: Request):
        raw = await request.body()  # raw BYTES — not request.json()
        sig = request.headers.get("X-Hookforge-Signature", "")  # absent -> "" (not KeyError)
        try:
            event = Webhook.verify(raw, sig, SECRET)
        except SignatureVerificationError:
            return Response(status_code=400)
        # event is trusted — dedupe on its message id, then process
        return Response(status_code=200)
    ```

=== "JavaScript (Express)"

    ```ts
    import express from "express";
    import { webhooks, SignatureVerificationError } from "hookforge";

    const app = express();
    const SECRET = "whsec_..."; // the endpoint.secret from step 4

    app.post(
      "/webhooks/hookforge",
      express.raw({ type: "application/json" }), // raw bytes — not express.json()
      async (req, res) => {
        try {
          const event = await webhooks.verify(
            req.body,
            req.header("x-hookforge-signature")!,
            SECRET,
          );
          res.sendStatus(200); // event is trusted
        } catch (err) {
          if (err instanceof SignatureVerificationError) return res.sendStatus(400);
          throw err;
        }
      },
    );
    ```

## 6. Watch the delivery

```python
for delivery in hf.deliveries.list(status="success"):
    print(delivery.id, delivery.status, delivery.last_http_status)
```

That's it. Next: the full [API Reference](api-reference.md), the
[Python](sdk-python.md) / [JS](sdk-javascript.md) SDK references, and runnable
[integration examples](integrations.md) for FastAPI, Django, Express, and Next.js.
