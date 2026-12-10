# Webhook Security

Verifying signatures is the line between "an event from Hookforge" and "anything on the
internet that can POST to your URL." **Skipping verification means accepting forged
events.** The SDKs ship a one-call helper so you never hand-roll it.

## The signature scheme

Every webhook carries an `X-Hookforge-Signature` header:

```
X-Hookforge-Signature: t=<unix_ts>,v1=<hex_hmac_sha256>
```

- **Signed content** is `f"{t}.{raw_body}"` — the timestamp, a dot, then the **raw
  request body bytes**.
- **Verification** recomputes `HMAC-SHA256(secret, f"{t}.{raw_body}")`, compares it to
  `v1` with a **constant-time** equality, and rejects the request if
  `|now − t| > tolerance` (default **300 s**) as replay protection.

The endpoint `secret` is returned **once**, when you create the endpoint. Store it like
a password.

## Use the helper

=== "Python"

    ```python
    from hookforge import Webhook, SignatureVerificationError

    try:
        event = Webhook.verify(raw_bytes, header, secret)  # tolerance=300 by default
    except SignatureVerificationError:
        ...  # reject with 400
    ```

=== "JavaScript"

    ```ts
    import { webhooks, SignatureVerificationError } from "hookforge";

    try {
      const event = await webhooks.verify(rawBody, header, secret); // async
    } catch (err) {
      if (err instanceof SignatureVerificationError) {/* reject with 400 */}
    }
    ```

## The raw-body pitfall (read this)

The signature is computed over the **exact bytes** Hookforge sent. If your framework
parses the JSON before your handler runs and you verify against
`json.dumps(parsed)` / `JSON.stringify(req.body)`, the re-serialized bytes differ (key
order, whitespace, unicode escaping, float formatting) and the HMAC **will never match**
— even for a genuine event. This is the number-one webhook-integration bug.

Get the raw bytes **before any body parser runs**:

| Framework | How to read the raw body |
|---|---|
| **FastAPI** | `await request.body()` — not `await request.json()` |
| **Django** | `request.body` (bytes) — access it before touching `request.POST` |
| **Express** | `express.raw({ type: "application/json" })` on the webhook route — not the global `express.json()` |
| **Next.js** | App Router: `await request.text()` in the route handler. Pages Router: `export const config = { api: { bodyParser: false } }` and read the stream |

Runnable versions of all four are in [Integrations](integrations.md).

## Handle at-least-once delivery

Hookforge delivers **at-least-once**: a worker can POST your endpoint, then die before it
records success, and the retry re-sends the same event. You can receive an event more
than once. Dedupe on the message id the payload carries **before** acting on it — verify
the signature *and* dedupe; a verified duplicate is still a duplicate.

## Secret handling

- **Keep the secret server-side.** Never ship it to a browser. The JS `verify` is for
  Node / edge handlers, not client code.
- **Rotate by re-creating** the endpoint if a secret leaks; the secret is shown only at
  creation.
- **TLS is verified.** Point `base_url` at your `https://` host in production (the SDK
  default is `http://localhost:8000`, for local self-hosting); the underlying HTTP
  clients verify TLS and expose no "disable TLS verify" flag.
- **The realtime stream** authenticates with a short-lived **access** JWT passed as
  `?token=` (a WS handshake can't carry an `Authorization` header) — never a refresh
  token.
