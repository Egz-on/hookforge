# Hookforge

**Open-source, self-hosted webhook delivery.** Register endpoints, send events, and
Hookforge signs, delivers, retries, and logs every webhook — HMAC-SHA256 signatures,
exponential-backoff retries, a dead-letter queue, live status, and delivery analytics.
Self-host it, own your data.

```
Your App                    Hookforge                  Your Endpoint
────────                    ─────────                  ─────────────
POST /api/v1/events/send →  Signs the payload     →    POST https://you.com/webhooks
                            Queues the delivery         Verifies the HMAC signature
                            Retries on failure          Processes the event
                            Logs everything
```

## Three lines to send

=== "Python"

    ```python
    from hookforge import Hookforge

    hf = Hookforge(api_key="hf_live_...", base_url="https://hooks.you.com")
    hf.events.send("order.created", {"order_id": 456, "amount": 99.99})
    ```

=== "JavaScript"

    ```ts
    import { Hookforge } from "hookforge";

    const hf = new Hookforge({ apiKey: "hf_live_...", baseUrl: "https://hooks.you.com" });
    await hf.events.send("order.created", { orderId: 456, amount: 99.99 });
    ```

## One call to verify

=== "Python"

    ```python
    from hookforge import Webhook

    sig = request.headers.get("X-Hookforge-Signature", "")  # absent -> "" (not KeyError)
    event = Webhook.verify(raw_body, sig, SECRET)
    ```

=== "JavaScript"

    ```ts
    import { webhooks } from "hookforge";

    const event = await webhooks.verify(rawBody, headers["x-hookforge-signature"], SECRET);
    ```

## Where to go next

<div class="grid cards" markdown>

- :material-rocket-launch: **[Quick Start](quickstart.md)** — from zero to a verified
  webhook in five minutes.
- :material-api: **[API Reference](api-reference.md)** — every endpoint with curl and
  both SDKs.
- :material-language-python: **[Python SDK](sdk-python.md)** ·
  :material-language-typescript: **[JS/TS SDK](sdk-javascript.md)** — the full client
  surface.
- :material-shield-key: **[Webhook Security](webhook-security.md)** — the HMAC scheme
  and the raw-body pitfall.
- :material-puzzle: **[Integrations](integrations.md)** — FastAPI, Django, Express,
  Next.js.
- :material-server: **[Self-hosting](self-hosting.md)** — Docker Compose and VPS.

</div>
