# Security Policy

## Reporting a vulnerability

Please report security vulnerabilities **privately** — do not open a public
issue or pull request.

Use GitHub's private vulnerability reporting: on the repository's **Security**
tab, choose **Report a vulnerability**. Include a description, affected
version/commit, reproduction steps, and impact. We aim to acknowledge a report
within a few business days and will coordinate a fix and disclosure timeline
with you.

## Supported versions

Hookforge is pre-1.0 and self-hosted. Security fixes land on `main`; run a
recent commit. The SDKs follow their own SemVer (see
[`sdks/VERSIONING.md`](sdks/VERSIONING.md)) — fixes ship in the latest minor.

## Webhook signature verification (read this before you build a receiver)

Every webhook Hookforge sends is signed. Verifying that signature is the line
between "an event from Hookforge" and "anything on the internet that can POST to
your URL." **Skipping verification means accepting forged events.** The SDKs
ship a first-class `webhooks.verify(...)` helper so you don't hand-roll it.

The scheme (identical on the server and in both SDKs):

```
X-Hookforge-Signature: t=<unix_ts>,v1=<hex_hmac_sha256>
```

- **Signed content** is `f"{t}.{raw_body}"` — the timestamp, a dot, then the
  **raw request body bytes**.
- **Verification** recomputes `HMAC-SHA256(secret, f"{t}.{raw_body}")` and
  compares it to `v1` with a **constant-time** equality
  (`hmac.compare_digest` / `crypto.timingSafeEqual` / Web Crypto), then rejects
  the request if `|now − t| > tolerance` (default **300 s**) as replay
  protection.

Three rules the helper enforces and your integration must respect:

1. **Verify the raw body, never a re-serialized object.** If your framework
   parses JSON before your handler runs and you verify against
   `JSON.stringify(parsed)` / `json.dumps(parsed)`, the bytes differ (key order,
   whitespace, escaping) and the signature will *never* match even for a genuine
   event. Read the raw bytes before any body parser runs (framework-specific
   guidance is in the docs).
2. **Keep the endpoint secret server-side.** Never ship it to a browser; the JS
   `verify` is for Node/edge handlers, not client code. The secret is returned
   once at endpoint creation — store it like a password.
3. **Comparison must be constant-time**, and TLS stays on
   (`base_url` defaults to `https://`) — the SDK offers no "disable TLS verify"
   convenience flag.

Because delivery is **at-least-once**, the same event can arrive more than once;
dedupe on the message id the verify helper surfaces before acting on it.

## Scope notes

- Outbound-request **SSRF** defense lives in endpoint registration on the server,
  not in the SDK — the SDK just registers URLs and must not weaken that guard.
- The realtime stream authenticates with a short-lived **access** JWT passed as
  `?token=`; never use a refresh token there.
