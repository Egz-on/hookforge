# Integration examples

> Each directory below is a complete, runnable example.

Runnable, framework-specific integrations, each showing both halves of the
story — **sending** an event with the SDK and **receiving + verifying** a signed
webhook (with the framework-specific way to read the *raw* request body, the
number-one webhook bug):

| Directory | Stack | Raw-body note |
|---|---|---|
| `fastapi/` | FastAPI (Python) | `await request.body()` (not `await request.json()`) |
| `django/` | Django (Python) | `request.body` (bytes; before touching `request.POST`) |
| `express/` | Express (Node) | `express.raw({ type: 'application/json' })` on the webhook route |
| `nextjs/` | Next.js (Node) | disable body parsing / read the `Request` body in the App Router |

See the Webhook Security docs and [`../SECURITY.md`](../SECURITY.md) for the
signature scheme these examples verify against.
