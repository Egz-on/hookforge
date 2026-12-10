# Phase 5 — SDK & Developer Experience (Weeks 18-22)

> **Goal:** Make integrating Hookforge a 3-line job — official SDKs, real documentation, copy-paste examples, and a Postman collection.

---

## What we're building

The developer-experience layer. Phases 2–4 built the platform; Phase 5 makes it *adoptable*. Without an SDK, every integrator hand-writes HTTP calls, re-derives the `Authorization: ApiKey …` scheme, and re-implements HMAC verification from the docs — and every one of them gets the raw-body verification subtly wrong. With an SDK, sending an event is `hf.events.send("order.created", {...})` and verifying an inbound webhook is one call.

> **Note on the schema:** Phase 5 **introduces no changes to the database schema** (erd.md §5, §8) — the SDKs and docs consume the **frozen** REST API of Phases 2–4. The one source-tree touch Phase 5 makes is **OpenAPI metadata** on the FastAPI app (description, `servers`, stable operation ids) so codegen produces clean output — no route, behavior, or schema change (see § *In-depth* F). If a genuine schema change turns out to be needed, it belongs to its owning phase and is recorded in `erd.md`, not here.

By the end of this phase:

1. **`pip install hookforge`** gives a typed Python SDK (sync **and** async) whose `Hookforge(api_key=…)` wraps every `/api/v1` resource;
2. **`npm install hookforge`** gives a typed JS/TS SDK with the same resource surface and a Promise-based client;
3. both SDKs ship a **webhook signature-verification helper** (`webhooks.verify(...)`) that reproduces the Phase-3 HMAC-SHA256 scheme exactly, including the raw-body + timestamp binding;
4. both SDKs map the uniform `{detail, code}` error envelope to **typed exceptions** and retry transient failures (429/5xx/transport) with backoff, safely (idempotent methods only);
5. a **documentation site** (MkDocs Material) covers Quick Start, API Reference, SDK Reference, framework integrations, webhook security, and self-hosting;
6. **integration examples** (FastAPI, Django, Express, Next.js) and a **Postman collection** (generated from the exported OpenAPI) round out onboarding;
7. **release pipelines** publish the Python package to PyPI and the JS package to npm on a version tag, and deploy the docs.

---

## Before you start — current state

Phase 4 is fully closed and merged (`main` tip `Merge pull request #5 from Egz-on/phase4`; 290 tests green). Phase 5 is **greenfield in a new dimension**: there is no client-library code, no JS toolchain, and no docs site anywhere in the repo. Unlike Phases 2–4, almost nothing here extends existing `src/` code — the SDKs live in **new package roots** and consume the running API from the outside. Verified by inspection: the repo has `src/`, `tests/`, `alembic/`, `docker/`, `docs/` (Markdown planning docs only), and `.github/workflows/ci.yml` (lint+test only) — and **none** of the assets below.

| State | Status | What remains for Phase 5 |
|---|---|---|
| Python SDK (`pip install hookforge`) | ✗ Not started | New `sdks/python/` package: client, resources, typed models, errors, retries, `webhooks.verify` |
| JS/TS SDK (`npm install hookforge`) | ✗ Not started | New `sdks/javascript/` package (first JS toolchain in the repo — no `package.json` exists yet) |
| Exported OpenAPI contract | ✗ Runtime-only | The app serves `/openapi.json` at runtime but exports **no file**; add `scripts/export_openapi.py` + app-level OpenAPI metadata (§ *OpenAPI contract*) |
| Documentation site | ✗ Not started | No `mkdocs.yml`/Docusaurus; `docs/` holds only `faza*.md` + design docs. Add a docs site (MkDocs Material) |
| Integration examples | ✗ Not started | New `examples/` (FastAPI, Django, Express, Next.js) |
| Postman collection | ✗ Not started | New `postman/` — generated from the exported OpenAPI, not hand-written |
| Release/publish pipelines | ✗ Not started | No PyPI/npm publish workflow, **no git tags** yet; CI runs lint+test only |
| `LICENSE`, `CONTRIBUTING.md` | ✗ Missing | README claims MIT + links `CONTRIBUTING.md` but neither file exists — add them (public-package hygiene) |

### The API contract that already exists (from Phases 2–4 — the SDKs consume it, don't change it)

This is the frozen surface the SDKs wrap. Every row was verified in code; the SDKs mirror it and **must not** require server changes (the sole exception is OpenAPI metadata, § *In-depth* F).

| Asset | Where | What Phase 5 does with it |
|---|---|---|
| Uniform error envelope `{detail, code}` | `presentation/api/v1/schemas/common.py` (`ErrorResponse`) | Map to typed SDK exceptions; `code` is a PascalCase exception name, or `ValidationError` / `internal_error` / `http_<status>` (§ *Errors*) |
| Exception → HTTP map (`_STATUS_BY_EXCEPTION`) | `presentation/exception_handlers.py` | Drives the status→exception fallback table in both SDKs (401/403/404/409/422/429/413/5xx) |
| API-key auth: `Authorization: ApiKey hf_live_…` | `presentation/dependencies/auth.py` (case-insensitive scheme) | The default SDK auth header; key format is `hf_live_` + `token_urlsafe(32)` (~51 chars) |
| JWT auth: `Authorization: Bearer <access_jwt>` (HS256, access 900 s / refresh 7 d) | `dependencies/auth.py`, `infrastructure/security/jwt_token_service.py` | Optional SDK auth mode; **required** for replay + live stream (below) |
| `/api/v1/auth` (register/login/refresh/logout), `/api/v1/api-keys` (CRUD) | `routers/auth.py`, `routers/api_keys.py` | SDK `auth` + `api_keys` resources; token rotation is single-use, Redis-backed |
| Resource routes: `endpoints`, `events/send`, `analytics`, `alert-rules`, `alert-notifications`, `deliveries` | `routers/*.py` (all under `/api/v1`) | One SDK resource namespace per group (§ *Route inventory*) |
| `POST /deliveries/{id}/replay` — **JWT only** (API key → 403) | `routers/deliveries.py` (`context.user_id is None` guard) | SDK surfaces the JWT-only capability honestly (§ *In-depth* E) |
| WebSocket `GET /ws/deliveries?token=<access_jwt>` (no `/api/v1` prefix; close `4401`) | `routers/ws.py` (mounted in `api/main.py`) | Optional realtime SDK feature; needs a JWT access token, not an API key |
| HMAC-SHA256 signing: `X-Hookforge-Signature: t=…,v1=…` over `f"{t}.{raw_body}"` | Phase-3 `SignatureService` (faza3 § *Signature scheme*) | Reimplemented **verbatim** in both SDKs' `webhooks.verify` |
| Rate limit: 429 + `Retry-After` (on `login`/`register` only today) | `dependencies/rate_limit.py` | SDK retry layer honors `Retry-After`; per-workspace API throttle is configured-but-unwired (§ *Out of scope*) |
| `FastAPI(title="Hookforge", version="0.1.0")` — no `description`, no `servers`, no custom OpenAPI | `presentation/api/main.py` | Enrich for codegen (§ *OpenAPI contract*); this is the only `src/` edit in the phase |

---

## Architecture decisions

The load-bearing decisions for this phase. As in faza3/faza4, the reasoning is the point.

| # | Decision | Choice | Reasoning |
|---|---|---|---|
| 1 | SDK generation strategy | **Hybrid**: generate typed models from the exported OpenAPI, hand-write the ergonomic resource facade | Pure codegen produces `client.send_event(EventSendRequest(...))`, not `hf.events.send("order.created", {...})`; pure hand-writing drifts from the API. Generate the truth (models/paths), hand-write the DX (§ *In-depth* A) |
| 2 | The contract source of truth | The **exported `openapi.json`** (from `app.openapi()`), committed to the repo | One artifact drives Python models, TS types, and the Postman collection — they can never disagree with each other, and a diff in CI catches contract drift |
| 3 | OpenAPI quality is a prerequisite | Add app-level `description`, `servers`, stable `operation_id`s **before** codegen | Generators name methods/classes off `operationId` + tags; the current app sets none, so codegen output would be ugly. Metadata-only, no behavior change (§ *In-depth* F) |
| 4 | SDK packaging | The SDK is **its own package** in a monorepo (`sdks/python`, `sdks/javascript`), not part of the app | The app is a self-hosted service (bare `domain/…` packages, unpublished, no `[build-system]`); the PyPI name `hookforge` is free and the SDK claims it (§ *In-depth* B) |
| 5 | Python sync + async | Ship a sync `Hookforge` (default) **and** an async `AsyncHookforge`, sharing one transport core | httpx gives both from one client; most integrators are sync (Django/Flask), workers/async frameworks want async — neither should be a second-class citizen |
| 6 | JS runtime target | Native `fetch` (Node 18+ / browsers / edge), no heavy HTTP dep; `ws` only for the optional Node realtime feature | Keeps the npm install tiny and works in edge runtimes; the platform's consumers are servers, so ESM+CJS dual output |
| 7 | Error model | Map `{detail, code}` + status to a typed hierarchy (`HookforgeError` → `AuthenticationError`/`NotFoundError`/`ConflictError`/`ApiValidationError`/`RateLimitError`/`ServerError`) | Callers `catch NotFoundError`, not `if status == 404`; key off the PascalCase `code`, fall back to status (§ *Errors*) |
| 8 | Client-side retries | Exponential backoff + full jitter on 429 (honor `Retry-After`)/5xx/transport, **idempotent methods only** | GET/DELETE are safe; `POST /events/send` is retried **only** when the caller passed an `idempotency_key` (the UK backstop makes it safe) — never blind-retry a create (§ *In-depth* C) |
| 9 | Idempotency surface | `idempotency_key` is an **optional explicit param** on `events.send`; the SDK never auto-generates one | Auto-generating would silently change dedup semantics; explicit keys let the caller own the retry window (faza5 idempotency note, erd.md §5 UK) |
| 10 | Webhook verification | A first-class `webhooks.verify(payload, header, secret, tolerance=300)` helper in **both** SDKs, constant-time, raw-body bound | The single highest-value DX feature for a webhook platform; must reproduce the Phase-3 scheme byte-for-byte or every consumer's verification is subtly wrong (§ *Webhook verification*) |
| 11 | Capability honesty (JWT-only) | Replay and the live WS stream require JWT; the SDK exposes them only on a JWT-authenticated client and raises a clear client-side error under API-key auth | The server returns 403 for API-key replay and needs a JWT for the WS `?token=`; the SDK should fail early and explain, not surface a bare 403 (§ *In-depth* E) |
| 12 | Pagination | Auto-paginating iterators over the `limit`/`offset` list routes (`deliveries`, `alert-notifications`), plus raw single-page access | Callers iterate all deliveries without managing offsets; document the offset-drift caveat (§ *In-depth* H) |
| 13 | Versioning | SDK SemVer **independent** of the server version; both SDKs pin the `/api/v1` path; the API version is a constant, not a moving target | A frozen contract means the SDK majors track SDK-breaking changes, not server releases; `/api/v1` is baked in so a future `/api/v2` is a new SDK major |
| 14 | Docs tooling | **MkDocs Material** (not Docusaurus) | The repo is Python-first and `docs/` is already Markdown; MkDocs needs no JS toolchain to build the site and deploys to GitHub Pages in one CI job |

---

## Expanded checklist

Organized by component (the Phase-5 analogue of faza3/faza4's per-layer split). Phase 5 is greenfield, so **everything here is real work** — all boxes start unchecked.

### A. Foundation — contract, scaffolding, metadata

- [x] Enrich the FastAPI OpenAPI in `presentation/api/main.py`: `description`, `servers` (from settings, e.g. `https://api.hookforge.example.com` + `http://localhost:8000`), `openapi_tags` metadata, and a `generate_unique_id_function` (or explicit `operation_id`s) so methods/classes generate cleanly — **metadata only** (§ *In-depth* F)
- [x] `scripts/export_openapi.py` — imports `app`, writes `openapi.json` to the repo root (or `contract/`) via `app.openapi()`, **no running server needed**; a CI check fails if the committed file drifts (`.github/workflows/contract.yml`)
- [x] Monorepo layout: `sdks/python/`, `sdks/javascript/`, `examples/`, `postman/`; keep the app (`src/`) untouched apart from A.1 — the `docs/` MkDocs **site config** is owned by and lands with § D (its pages), so it isn't scaffolded here to avoid a non-buildable `mkdocs.yml`
- [x] Repo hygiene for public packages: add `LICENSE` (MIT, per README) and `CONTRIBUTING.md` (README already links it); a shared `SECURITY.md` note for the verification helper
- [x] Decide + document the version-pinning contract: SDK SemVer, `/api/v1` baked in, a single `HOOKFORGE_API_VERSION` constant per SDK (`sdks/VERSIONING.md`)

### B. Python SDK (`sdks/python/`, `pip install hookforge`)

- [x] `pyproject.toml` with a real `[build-system]` (hatchling), `[project]` metadata (name `hookforge`, classifiers, urls, MIT), `requires-python >=3.9`, runtime dep `httpx` only, dev deps (`pytest`, `respx`, `mypy`, `ruff`, `build`, `twine`)
- [x] Transport core: `_Transport` wrapping `httpx.Client`/`AsyncClient` — base URL, `Authorization` header injection, timeouts, the retry/backoff policy (Decision #8), a `User-Agent: hookforge-python/<ver>`
- [x] `Hookforge(api_key=…, base_url=…, timeout=…, max_retries=…)` (sync) and `AsyncHookforge(...)` (async), sharing the resource + model layer
- [x] Typed models mirroring `openapi.json` in `hookforge/models.py` — **hand-written on stdlib** rather than `openapi-python-client` (its `attrs`-based output would add a runtime dep, violating "httpx only"); the committed `openapi.json` + `contract.yml` gate keep them honest, and unit tests cover parsing
- [x] Resource namespaces (hand-written facade): `events`, `endpoints`, `api_keys`, `alerts` (rules + notifications), `deliveries` (list/get/attempts/replay), `analytics`, `auth` (register/login/refresh/logout)
- [x] `events.send(event_type, payload, *, idempotency_key=None) -> EventSendResult` (202 new / 200 duplicate; expose `.duplicate`)
- [x] Typed error hierarchy (`errors.py`) + the `{detail, code}` → exception mapper (Decision #7) — 403 is `PermissionDeniedError` (not `PermissionError`, which would shadow the builtin)
- [x] Auto-paginating iterators for `deliveries.list()` / `alerts.notifications()` (Decision #12)
- [x] `webhooks.verify(payload, header, secret, tolerance=300)` — stdlib `hmac`/`hashlib`, constant-time, raw-body bound (§ *Webhook verification*); golden vector cross-checked against the server `SignatureService`
- [x] Optional realtime: `AsyncHookforge(access_token=…).deliveries.stream()` async iterator over `/ws/deliveries` (JWT-gated; clear error under API-key auth) — behind an extra `pip install hookforge[realtime]` (adds `websockets`)
- [x] `py.typed` marker; full type hints; `mypy`-clean; `ruff`-clean

### C. JavaScript/TypeScript SDK (`sdks/javascript/`, `npm install hookforge`)

- [x] `package.json` (name `hookforge`, ESM+CJS dual build via `tsup`, `types` export, `sideEffects:false`), TypeScript strict, native `fetch`
- [x] `new Hookforge({ apiKey, baseUrl?, timeoutMs?, maxRetries? })` — Promise-based client, one transport module with the same retry/backoff policy
- [x] TS types generated from `openapi.json` (`openapi-typescript` → `src/types.ts`) + hand-written camelCase resource facade mirroring the Python namespaces (drift-checked: the mappers reference the generated wire types)
- [x] `hf.events.send('order.created', { orderId: 456 }, { idempotencyKey })` → typed result
- [x] Typed error classes (`HookforgeError` subclasses) with the same `{detail, code}` mapping (403 → `PermissionDeniedError`)
- [x] `async *` pagination iterators for deliveries / notifications
- [x] `hookforge.webhooks.verify(payload, header, secret, toleranceSeconds?)` — Web Crypto `HMAC`, constant-time compare, raw-body bound; usable in Node **and** edge runtimes (**async** — Web Crypto's HMAC is Promise-based; golden vector cross-checked against the server)
- [x] Optional realtime `hf.deliveries.stream()` async iterator over `/ws/deliveries` (global `WebSocket`, or the `ws` peer dep on Node 18-20) — JWT-gated, same caveat
- [x] Works in Node 18+, browsers, and edge; no secret ever shipped to the browser (verify is server-side)

### D. Documentation, examples & Postman

- [x] MkDocs Material site (`docs/` + `mkdocs.yml`): Quick Start (5-min), API Reference (every endpoint w/ curl + both SDKs), SDK Reference (Python + JS), Webhook Security, Self-hosting (Docker/VPS) — builds clean under `mkdocs build --strict`; internal planning docs excluded via `exclude_docs`
- [x] Framework integration guides + runnable `examples/`: **FastAPI**, **Django**, **Express**, **Next.js** — each shows send + receive-and-verify with the framework-correct raw-body read
- [x] Webhook-security page: the exact HMAC scheme, the raw-body pitfall per framework (§ *Webhook verification*), replay tolerance
- [x] Postman collection in `postman/`, **generated** from `openapi.json` (`openapi-to-postmanv2`), post-processed to `{{base_url}}` + collection-level `ApiKey {{api_key}}` auth, with an environment file
- [x] README rewrite: replaced the "coming soon" SDK line with real install + 3-line usage (both SDKs), added a local/dev (uv) run section, and fixed the Docker command

### E. Tests & release pipelines

- [x] Python unit: transport (auth header, timeout), error mapping (each `code`→exception), retry/backoff (429 `Retry-After`, 5xx, transport; no-retry on 4xx/non-idempotent), pagination, **signature-verify golden vectors** — via `respx` mock transport (implemented in § B; 60 tests)
- [x] Python e2e (marked, opt-in): the SDK against the real API from `docker/docker-compose.yml` — register → create endpoint → send event → list deliveries → replay (JWT); marked `e2e` + skipped unless `HOOKFORGE_E2E_BASE_URL` is set (the signed-payload round-trip is covered deterministically by the cross-SDK vectors)
- [x] JS unit: same matrix via injected mock `fetch`; verify runs on the Web Crypto path (Node + edge share it) — implemented in § C; 55 tests
- [x] **Cross-SDK contract + signature vectors**: `scripts/generate_signature_vectors.py` emits `sdks/signature-vectors.json` from the server's `SignatureService`; **both** SDKs verify against it (`test_signature_vectors.py` / `signatureVectors.test.ts`) and `contract.yml` fails on drift — the anti-drift gate
- [x] Docs build passes in CI (`docs.yml`, `mkdocs build --strict`); example snippets are tested (`sdk-ci.yml`: `py_compile` the Python examples, `node --check` Express, `esbuild` transpile the Next.js TS)
- [x] `.github/workflows/`: `release-python.yml` (tag `py-v*` → `uv build` → `twine check` → PyPI trusted publishing), `release-js.yml` (tag `js-v*` → `npm publish --provenance`), `docs.yml` (MkDocs → GitHub Pages), `contract.yml` (regenerate `openapi.json` + signature vectors + JS types, fail on drift); plus `sdk-ci.yml` runs the SDK suites on every PR

---

## Detailed flows

### SDK request lifecycle

```
hf.events.send("order.created", {...}, idempotency_key="ord-456-v1")
        │
        ▼
  Resource facade builds the request  (POST /api/v1/events/send, JSON body)
        │
        ▼
  Transport core:
    ├── inject Authorization: ApiKey hf_live_…   (+ User-Agent, Content-Type)
    ├── resolve base_url  (default https://…, override in ctor)
    └── send via httpx / fetch  (with timeout)
        │
        ▼
  Response?
    ├── 2xx → parse JSON → typed model (EventSendResult: 202 new / 200 duplicate)
    ├── 429 → Retry-After? backoff+jitter → retry (bounded)          ┐ idempotent
    ├── 5xx / transport error → backoff+jitter → retry (bounded)     ┘ or POST+idem-key only
    └── 4xx (≠429) → map {detail, code} → raise typed error (no retry)
```

### Webhook verification — receiver side (what the SDK does for the integrator)

```
Inbound POST from Hookforge to the consumer's endpoint
  headers: X-Hookforge-Signature: t=<unix_ts>,v1=<hex_hmac_sha256>
  body:    <raw bytes>   ← MUST be the raw body, not re-serialized JSON
        │
        ▼
  hookforge.webhooks.verify(raw_body, signature_header, endpoint_secret, tolerance=300)
        │
        ├── parse t and v1 from the header
        ├── expected = HMAC_SHA256(secret, f"{t}.{raw_body}")            (hex)
        ├── hmac.compare_digest(expected, v1)   ← constant-time
        │       └── mismatch → raise SignatureVerificationError
        └── |now - t| > tolerance → raise SignatureVerificationError     (replay guard)
        │
        ▼
  returns the parsed payload (dict / object)  → safe to act on
```

### Contract → codegen → facade pipeline

```
FastAPI app  ──app.openapi()──▶  scripts/export_openapi.py  ──▶  openapi.json  (committed)
        │                                                             │
        │                                          ┌──────────────────┼──────────────────┐
        │                                          ▼                  ▼                  ▼
        │                         openapi-python-client   openapi-typescript    openapi-to-postman
        │                                   │                     │                    │
        ▼                                   ▼                     ▼                    ▼
  (metadata: description,          hookforge/_models/**    src/types.ts        postman/collection.json
   servers, operation_id)                   │                     │
                                            ▼                     ▼
                              hand-written Python facade   hand-written TS facade
                              (events, endpoints, …)       (events, endpoints, …)
```

### Release / publish pipeline

```
git tag py-v1.0.0                       git tag js-v1.0.0
        │                                       │
        ▼                                       ▼
  release-python.yml                      release-js.yml
    ├── uv build (sdists/wheels)            ├── tsup build (ESM+CJS+types)
    ├── twine check                         ├── npm pack / provenance
    └── trusted-publish → PyPI              └── npm publish → npm registry
        │                                       │
        └───────────────┬───────────────────────┘
                        ▼
              docs.yml → MkDocs build → deploy GitHub Pages
```

### Realtime subscribe (JWT-gated)

```mermaid
sequenceDiagram
    participant S as SDK (AsyncHookforge, JWT)
    participant A as FastAPI (/ws/deliveries)
    participant R as Redis pub/sub
    S->>A: WS handshake ?token=<access_jwt>
    A->>A: decode token (must be "access") → workspace_id  (before accept)
    alt invalid / non-access / no workspace
        A-->>S: close 4401  → SDK raises AuthenticationError
    else valid
        A-->>S: accept()
        A->>R: SUBSCRIBE ws:deliveries:{workspace_id}
        R-->>A: {endpoint_id, status, latency_ms, error}
        A-->>S: forward event  → yielded by the async iterator
    end
```

---

## What integration with the SDK looks like

### Without an SDK (raw HTTP)

```python
import httpx

response = httpx.post(
    "https://hookforge.example.com/api/v1/events/send",
    headers={"Authorization": "ApiKey hf_live_abc123..."},
    json={"event_type": "order.created", "payload": {"order_id": 456, "amount": 99.99}},
)
```

### With the Python SDK

```python
from hookforge import Hookforge

hf = Hookforge(api_key="hf_live_abc123...")
result = hf.events.send("order.created", {"order_id": 456, "amount": 99.99})
# result.message_id, result.delivery_ids, result.duplicate
```

### With the JavaScript SDK

```javascript
import { Hookforge } from 'hookforge';

const hf = new Hookforge({ apiKey: 'hf_live_abc123...' });
const result = await hf.events.send('order.created', { orderId: 456, amount: 99.99 });
```

> **Idempotency:** `webhook_messages` has a unique `(workspace_id, idempotency_key)` (erd.md §5, §9). The SDKs expose it as an optional parameter on `events.send`, so client-side retries (timeout, flaky network) don't create duplicate events:
>
> ```python
> hf.events.send("order.created", {"order_id": 456}, idempotency_key="ord-456-v1")
> ```
>
> A duplicate key returns the original message (HTTP 200, `result.duplicate is True`) instead of dispatching again. This is also what makes the transport safe to auto-retry a `send` (Decision #8, § *In-depth* C).

### Receiving & verifying a webhook (the other half of the story)

```python
from hookforge import Webhook, SignatureVerificationError

@app.post("/webhooks/hookforge")
async def receive(request):
    raw = await request.body()  # raw bytes — NOT request.json()
    try:
        event = Webhook.verify(raw, request.headers["X-Hookforge-Signature"], SECRET)
    except SignatureVerificationError:
        return Response(status_code=400)
    # event is trusted; dedup on event["_message_id"] (at-least-once, faza3 § C)
```

---

## OpenAPI contract & codegen

The exported `openapi.json` is the spine of the whole phase — Python models, TS types, and the Postman collection all derive from it, so they cannot disagree.

**Why the app needs metadata first.** Code generators name client methods and model classes from `operationId`, `tags`, and component schema names. The app today is `FastAPI(title="Hookforge", version="0.1.0")` with **no `description`, no `servers`, no `openapi_tags`, and default operation ids** (function-name-derived, not stable). Faza4 added per-route `tags`/`summary`/`description`, which is a good start, but the app-level gaps make codegen output ugly and the server URL unknown to Postman. Phase 5's foundation task adds:

- `description` + `contact` + `license_info` on the app;
- `servers=[…]` sourced from settings (prod + `http://localhost:8000` for local);
- `openapi_tags` metadata (one entry per resource group already used as route `tags`);
- a `generate_unique_id_function` that yields stable `operation_id`s like `events_send`, `endpoints_list`, `deliveries_replay` — so both generators produce `hf.events.send`-shaped names.

This is **metadata only** — no route, request/response schema, status code, or behavior changes (§ *In-depth* F). `scripts/export_openapi.py` then dumps `app.openapi()` to a committed file; `contract.yml` regenerates it in CI and fails on drift, so the SDKs can never silently fall behind the API.

**The codegen boundary.** The generated layer is the **models/types + raw path map** only. The public, ergonomic facade (`hf.events.send(...)`, resource namespaces, pagination iterators, `webhooks.verify`) is **hand-written** on top — the generated code is an implementation detail vendored under a private module (§ *In-depth* A).

---

## Webhook signature verification

The single most important thing the SDK does for a consumer. It must reproduce the Phase-3 server scheme **exactly** — any deviation means every integrator's verification is quietly wrong.

**The scheme (from faza3 § *Signature scheme*, unchanged):**

```
X-Hookforge-Signature: t=<unix_ts>,v1=<hex_hmac_sha256>
```

- **Signed content:** `f"{t}.{raw_body}"` — the timestamp, a dot, then the **raw request body bytes** (not the re-serialized dict).
- **Verification:** parse `t` and `v1`; recompute `HMAC-SHA256(secret, f"{t}.{body}")`; compare with a **constant-time** equal (`hmac.compare_digest` / `crypto.timingSafeEqual` / Web Crypto); reject if `|now − t| > tolerance` (default 300 s) as replay protection.

**SDK helper contract (both languages):**

| SDK | Signature |
|---|---|
| Python | `Webhook.verify(payload: bytes, header: str, secret: str, tolerance: int = 300) -> dict` — returns the parsed payload or raises `SignatureVerificationError` |
| JS/TS | `webhooks.verify(payload: string \| Uint8Array, header: string, secret: string, toleranceSeconds = 300): unknown` — returns the parsed payload or throws `SignatureVerificationError` |

**The raw-body pitfall — the docs must teach it.** Many frameworks parse JSON before your handler sees the body; verifying against `JSON.stringify(req.body)` re-serializes with different key order/whitespace and **the signature will never match**. Each integration example shows the framework-specific way to get raw bytes:

- **FastAPI:** `await request.body()` (not `await request.json()`).
- **Django:** `request.body` (bytes; access it before touching `request.POST`).
- **Express:** `express.raw({ type: 'application/json' })` on the webhook route (not the global `express.json()`).
- **Next.js:** disable body parsing for the route (`export const config = { api: { bodyParser: false } }` / read the `Request` body in the App Router).

**Anti-drift.** The server's `SignatureService` generates canonical golden vectors (fixed secret + timestamp + body → known `v1`); both SDKs' verify functions are tested against the same vectors (§ *Testing plan*), so a change to the scheme on either side is caught immediately.

---

## Route inventory (the SDK resource map)

The frozen surface, grouped as the SDK namespaces mirror it. All paths under `/api/v1` except WS and `/health`. Auth column: **ws** = `Authorization: ApiKey …` or `Bearer …` (either works); **public** = none; **jwt** = JWT required.

| SDK namespace | Method | Path | Auth | Success | Notes |
|---|---|---|---|---|---|
| `auth` | POST | `/auth/register` | public | 201 | rate-limited; returns `{user_id, workspace_id}` (no tokens) |
| `auth` | POST | `/auth/login` | public | 200 | rate-limited; `{access_token, refresh_token, token_type:"bearer", expires_in}` |
| `auth` | POST | `/auth/refresh` | public | 200 | single-use rotation; theft → revoke-all |
| `auth` | POST | `/auth/logout` | public | 204 | revokes the refresh jti |
| `api_keys` | POST | `/api-keys` | ws | 201 | `raw_key` returned **once** |
| `api_keys` | GET | `/api-keys` | ws | 200 | list (no hash/raw key) |
| `api_keys` | DELETE | `/api-keys/{id}` | ws | 204 | revoke |
| `endpoints` | POST | `/endpoints` | ws | 201 | `secret` returned **once** (`EndpointCreatedResponse`) |
| `endpoints` | GET | `/endpoints` · `/endpoints/{id}` | ws | 200 | read model omits `secret` |
| `endpoints` | PATCH | `/endpoints/{id}` | ws | 200 | `url`/`event_types`/`is_active` (no secret rotation) |
| `endpoints` | DELETE | `/endpoints/{id}` | ws | 204 | 409 if it has delivery history |
| `events` | POST | `/events/send` | ws | 202 / 200 | 202 new, 200 on idempotency hit (`duplicate=true`) |
| `analytics` | GET | `/analytics/overview` | ws | 200 | workspace rollup |
| `analytics` | GET | `/analytics/endpoints/{id}` | ws | 200 | per-endpoint (`last_failure`, `failure_reasons`) |
| `alerts` | POST/GET/GET{id}/PATCH{id}/DELETE{id} | `/alert-rules` | ws | 201/200/204 | CRUD |
| `alerts` | GET | `/alert-notifications` | ws | 200 | `limit`/`offset` |
| `deliveries` | GET | `/deliveries` | ws | 200 | filters: `endpoint_id`, `status∈{pending,success,dead_letter}`, `since`, `until`, `limit(1–200)`, `offset` |
| `deliveries` | GET | `/deliveries/{id}` · `/deliveries/{id}/attempts` | ws | 200 | detail + attempt log |
| `deliveries` | POST | `/deliveries/{id}/replay` | **jwt** | 202 | API key → **403** (§ *In-depth* E) |
| `deliveries` | WS | `/ws/deliveries?token=<jwt>` | **jwt** | — | close `4401` on bad token; no `/api/v1` prefix |
| `health` | GET | `/health` | public | 200 | `{"status":"ok"}` |

> **`status=failed` is rejected (422).** The `deliveries.list` filter accepts only `{pending, success, dead_letter}` — `failed` is never persisted (faza4 § *In-depth* H). The SDK's `status` param is typed to the durable set; passing `"failed"` should be a **client-side** error, not a 422 round-trip.

---

## Python SDK design

*(New for Phase 5. Layout mirrors the app's conventions where sensible, but this is an independent package.)*

### Module layout

```
hookforge/
  __init__.py          # Hookforge, AsyncHookforge, Webhook, error classes, __version__
  _transport.py        # httpx wrapper: auth, timeouts, retry/backoff, UA
  _models/             # generated from openapi.json (vendored, private)
  resources/           # events.py, endpoints.py, api_keys.py, alerts.py,
                       #   deliveries.py, analytics.py, auth.py  (hand-written facade)
  errors.py            # HookforgeError hierarchy + {detail,code}→exc mapper
  webhooks.py          # Webhook.verify (stdlib hmac/hashlib)
  pagination.py        # auto-paginating iterators
  realtime.py          # optional WS stream (extra: hookforge[realtime])
  py.typed
```

### Client & resources

| Surface | Contract |
|---|---|
| `Hookforge(api_key, *, base_url=…, timeout=30, max_retries=3)` | Sync client; `.events`, `.endpoints`, `.api_keys`, `.alerts`, `.deliveries`, `.analytics`, `.auth` |
| `AsyncHookforge(...)` | Same surface, `await`-able; the only client that exposes `.deliveries.stream()` (JWT) |
| `events.send(event_type, payload, *, idempotency_key=None)` | → `EventSendResult(message_id, delivery_ids, duplicate)` |
| `endpoints.create/list/get/update/delete` | `create` returns the one-time `secret`; reads never do |
| `deliveries.list(*, endpoint_id=None, status=None, since=None, until=None) -> Iterator` | Auto-paginates `limit`/`offset`; `.page(...)` for a single page |
| `deliveries.replay(delivery_id)` | JWT client only; raises `PermissionError`-style `AuthenticationRequiredError` under API-key auth before hitting the network |
| `webhooks.verify(payload, header, secret, tolerance=300)` | Static/free function; no client or network needed |

### Errors

`errors.py` maps `(status, code, detail)` → a typed exception. The mapper keys off the PascalCase `code` first (e.g. `EndpointNotFoundError`, `DeliveryNotReplayableError`), then falls back to status class:

| Server | SDK exception |
|---|---|
| 401 (`InvalidCredentialsError`, `InvalidTokenError`, `ApiKeyInactiveError`, …) | `AuthenticationError` |
| 403 (`UserInactiveError`, replay-without-JWT `http_403`) | `PermissionError` |
| 404 (`*NotFoundError`) | `NotFoundError` |
| 409 (`UserAlreadyExistsError`, `EndpointInUseError`, `DeliveryNotReplayableError`, `DuplicateIdempotencyKeyError`) | `ConflictError` |
| 422 (`ValidationError`, `Invalid*Error`, `WeakPasswordError`) | `ApiValidationError` |
| 429 (`http_429`) | `RateLimitError` (carries `retry_after`) |
| 413 (`RequestEntityTooLarge`) | `PayloadTooLargeError` |
| 5xx / `internal_error` / transport | `ServerError` / `TransportError` |

> **Two unmapped server cases:** `MaxFailuresReachedError` and `EndpointInactiveError` are defined domain-side but **not** in `_STATUS_BY_EXCEPTION`, so they arrive as **400** with `code` = the class name. The SDK's fallback (`status 400 → HookforgeError` carrying `code`) handles them without a special case; note them in the SDK Reference so they aren't mistaken for a client bug.

---

## JavaScript/TypeScript SDK design

*(New for Phase 5 — the first JS toolchain in the repo; no `package.json` exists yet.)*

### Module layout

```
sdks/javascript/
  package.json         # name "hookforge", ESM+CJS via tsup, "types", sideEffects:false
  src/
    index.ts           # Hookforge, webhooks, error classes, VERSION
    transport.ts       # fetch wrapper: auth, timeout (AbortController), retry/backoff
    types.ts           # generated from openapi.json (openapi-typescript)
    resources/         # events.ts, endpoints.ts, apiKeys.ts, alerts.ts,
                       #   deliveries.ts, analytics.ts, auth.ts
    errors.ts          # HookforgeError subclasses + {detail,code} mapper
    webhooks.ts        # verify() via Web Crypto (edge-safe) / node:crypto
    pagination.ts      # async-generator iterators
    realtime.ts        # optional WS stream (ws in Node)
```

### Surface (mirrors Python)

| Surface | Contract |
|---|---|
| `new Hookforge({ apiKey, baseUrl?, timeoutMs?, maxRetries? })` | `.events`, `.endpoints`, `.apiKeys`, `.alerts`, `.deliveries`, `.analytics`, `.auth` |
| `hf.events.send(eventType, payload, { idempotencyKey? })` | → `{ messageId, deliveryIds, duplicate }` |
| `for await (const d of hf.deliveries.list({ status }))` | async-generator pagination |
| `hf.deliveries.replay(id)` | JWT client only; throws `AuthenticationRequiredError` under API-key auth |
| `webhooks.verify(payload, header, secret, toleranceSeconds?)` | Web Crypto HMAC; runs in Node **and** edge |

> **Naming translation:** the API uses snake_case JSON (`event_type`, `message_id`, `p50_latency_ms`); the TS facade exposes camelCase (`eventType`, `messageId`, `p50LatencyMs`) and maps at the transport edge. The generated `types.ts` keeps the wire names; the hand-written facade is the camelCase boundary — document the mapping so users of the raw types aren't surprised.

---

## Documentation site

MkDocs Material (Decision #14), built and deployed by CI. Structure (fulfilling the faza5 "documentation will contain" list):

| Section | Contents |
|---|---|
| **Quick Start (5 min)** | Get an API key → `pip/npm install` → send one event → receive + verify one webhook |
| **API Reference** | Every endpoint from the route inventory: curl + Python + JS, request/response shapes, error codes |
| **SDK Reference** | Python (`Hookforge`/`AsyncHookforge`, resources, errors, pagination, realtime) + JS (mirror) |
| **Integrations** | FastAPI, Django, Express, Next.js — send + receive-and-verify, each with the raw-body note |
| **Webhook Security** | The HMAC scheme, the raw-body pitfall per framework, replay tolerance, secret handling |
| **Self-hosting** | Docker Compose (the existing `docker/` stack) + VPS; **Kubernetes/Helm is Phase 6** (erd.md §8) |

> The **WebSocket** is not in the OpenAPI schema (OpenAPI 3.0 has no WS); document `/ws/deliveries` (JWT `?token=`, event shape, `4401`) in the SDK Reference realtime page, as faza4 does in the route docstring.

---

## Constraints & indexes (from erd.md §5) — no changes

**Phase 5 adds no tables, columns, constraints, or indexes.** The SDKs and docs are pure API consumers; the schema is frozen at the Phase-4 state (erd.md §5 lists Phase 5 as "No schema changes. SDKs consume the existing REST API"; erd.md §8 rollout table shows Phase 5 with an empty product-tables column). The relevant *contract* invariants the SDKs rely on — and must not assume beyond — are:

| Invariant | Source | SDK reliance |
|---|---|---|
| `(workspace_id, idempotency_key)` UK | erd.md §5 | Makes `events.send` auto-retry safe when a key is passed (§ *In-depth* C) |
| `(webhook_message_id, endpoint_id)` UK | erd.md §5 | Why replay **clones** the message rather than re-delivering (faza4 § *In-depth* B) — the SDK's `replay` returns a **new** delivery id |
| `delivery_attempts` append-only | erd.md §5 | `deliveries.attempts(id)` is a growing log, safe to page |
| `message_deliveries.status ∈ {pending,success,dead_letter}` (durable) | faza4 § *In-depth* H | The `deliveries.list` status filter type — `failed` excluded |

---

## In-depth clarifications — design decisions

### A) Why hybrid codegen, not pure-generated and not pure-hand-written

Pure generation from OpenAPI gives you type-safe models for free and they never drift from the API — but the surface is mechanical: `client.send_event_events_send_post(EventSendRequest(event_type=…, payload=…))`. That is not the 3-line DX the phase exists to deliver. Pure hand-writing gives the clean `hf.events.send("order.created", {...})` but the request/response models are copied by hand and rot the first time a schema changes. The hybrid keeps each half doing what it's good at: **generate the models and the raw path map** (the mechanical, drift-prone part) and vendor them as a private module; **hand-write the thin resource facade** (the ergonomic, judgement part) on top. A contract-drift CI check (`contract.yml`) regenerates `openapi.json` and fails on a diff, so the generated half is provably in sync, and the hand-written half is small enough to review.

### B) Package naming — the `hookforge` collision that isn't

The app's `pyproject.toml` declares `name = "hookforge"`, which looks like it collides with `pip install hookforge`. It doesn't, for two reasons. First, the app is **not a distributable package**: it has no `[build-system]`, uses bare top-level packages (`domain/`, `application/`, `infrastructure/`, `presentation/`) reached via `pythonpath = ["src"]`, and is deployed as a Docker service — it is never uploaded to PyPI and is not importable as `import hookforge`. Second, PyPI/npm namespaces are global and independent of any private project name. So the SDK legitimately **claims `hookforge` on PyPI and npm** (matching the faza5 examples and the README's promised `pip install hookforge`). The SDK lives in its own monorepo root (`sdks/python`, `sdks/javascript`) with real build/publish metadata; the app stays as-is. If the app ever needs to be published (it shouldn't), it would take a different distribution name — the SDK owns the clean one because that is the name developers type.

### C) Client-side retries and idempotency — retry the safe things only

A network timeout doesn't tell you whether the server processed the request. Blindly retrying a `POST /events/send` on a timeout can double-dispatch an event. So the transport retries **only** requests that are safe to repeat: `GET` and `DELETE` (idempotent by HTTP semantics), and `POST /events/send` **only when the caller supplied an `idempotency_key`** — because then the server's `(workspace_id, idempotency_key)` UK collapses the duplicate to the original message (HTTP 200, `duplicate=true`) instead of dispatching twice. Retries fire on `429` (honoring `Retry-After`), `5xx`, and transport errors, with exponential backoff + full jitter and a bounded attempt count. `POST /auth/*` and un-keyed `events.send` are **never** auto-retried. This mirrors the server's own at-least-once philosophy (faza3 § *In-depth* C): the SDK makes retries safe by leaning on the same idempotency backstop the server already enforces, rather than inventing a client-only guarantee.

### D) Verifying against the raw body — why re-serialization breaks it

The signature is computed over `f"{t}.{raw_body}"` where `raw_body` is the exact bytes Hookforge sent. If the consumer's framework has already parsed the JSON and the SDK verifies against `json.dumps(parsed)`, the re-serialized bytes differ (key order, whitespace, unicode escaping, float formatting) and the HMAC will not match — even though the payload is authentic. This is the number-one webhook-integration bug in the wild, so the SDK helper **takes raw bytes** (never a parsed object), and each framework guide shows how to obtain them before any body parser runs (§ *Webhook verification*). The comparison is constant-time (`hmac.compare_digest` / `timingSafeEqual` / Web Crypto) to avoid a timing side-channel on the signature, and the timestamp tolerance (default 300 s, matching the server's `SIGNATURE_TOLERANCE_SECONDS`) rejects replays of an old, still-validly-signed body.

### E) The API-key vs JWT capability split — surface it honestly

Two features require JWT and reject API keys: **replay** (`POST /deliveries/{id}/replay` returns 403 when `context.user_id is None`, because it audits `actor_user_id` — a human actor an API key doesn't carry) and the **live WS stream** (`/ws/deliveries?token=` needs an *access* JWT because a browser can't set an `Authorization` header on the handshake). Every other resource route accepts either credential. The SDK models this in the type/auth layer rather than leaking a bare 403: a client constructed with `api_key=…` exposes `deliveries.replay` and `deliveries.stream` but raises a clear `AuthenticationRequiredError("replay requires user/JWT auth, not an API key")` **before** the network call; a client constructed from a login (`access_token=…`) enables them. The docs state plainly that dashboards use JWT clients and machine integrations use API-key clients, and which features each unlocks.

### F) OpenAPI enrichment is the one server touch — and it's metadata

The plan is emphatic that Phase 5 changes no schema and no behavior, yet it does edit `presentation/api/main.py`. The reconciliation: the edit adds **OpenAPI document metadata only** — `description`, `servers`, `openapi_tags`, and a deterministic `operation_id` function. None of that changes a route, a request/response body, a status code, an auth rule, or a database object; it changes the *description* of the API, which is exactly what codegen and Postman read. It is confined to Phase 5 because it exists solely to make the SDKs' generated layer clean (Decision #3, § *OpenAPI contract*). If, while wiring the SDKs, a real gap in the API surface appears (a missing field, a wrong type), that is a Phase-2/3/4 defect and is fixed in that phase with an `erd.md` note — not smuggled in here.

### G) At-least-once means the SDK must teach dedup

Hookforge delivers at-least-once (faza3 § *In-depth* C): a consumer can receive the same event twice (worker POSTs, then dies before committing `mark_success`; the retry re-sends). The SDK can't change that guarantee, but it can make consumers handle it correctly. The `webhooks.verify` return value exposes the message identity (e.g. surfaces the `message_id`), and every receive-side example dedups on it before acting. Documenting this next to the verify helper is part of the deliverable — an SDK that verifies signatures but lets users double-process events has only solved half the problem.

### H) Offset pagination and its consistency caveat

The list routes (`deliveries`, `alert-notifications`) use `limit`/`offset`, not cursors. The SDK's auto-paginator walks offsets until a short page, which is ergonomic but has a known caveat: on a dataset that is actively growing (new deliveries arriving mid-iteration), offset paging can **skip or repeat** rows as earlier pages shift. The SDK documents this and recommends bounding long scans with `since`/`until` (both routes accept a time window) for stable results; a cursor-based listing, if the volume ever demands it, is a server change for a later phase (erd.md §12 territory), not something the SDK can paper over.

---

## Security — notes

- **Never log credentials.** The transport must never log the `Authorization` header, the API key, an endpoint `secret`, or a JWT. Redact by default; a debug mode logs method/path/status only.
- **Webhook verification is mandatory, constant-time, raw-body.** The helper uses `hmac.compare_digest`/`timingSafeEqual`/Web Crypto and takes raw bytes; the docs frame skipping verification as accepting forged events (§ *Webhook verification*).
- **The verify helper stays server-side.** Never ship the endpoint `secret` to a browser; the JS `verify` is for Node/edge handlers, not client code. Say so explicitly in the JS docs.
- **Short-lived tokens for the WS stream.** `?token=` can leak into logs/proxies, so the realtime client uses a short-lived **access** JWT (never a refresh token), matching the server's `token_type == "access"` check and `4401` rejection.
- **TLS on by default.** `base_url` defaults to `https://`; the SDK does not offer a "disable TLS verify" convenience flag (parallels the server's httpx `verify=True`, faza3).
- **SSRF is a server concern, not the SDK's.** The outbound-POST SSRF defense lives in endpoint registration (faza3 § E); the SDK just registers URLs — don't re-implement or weaken that guard client-side.
- **Rate-limit friendliness.** Honor `Retry-After` on 429; expose `retry_after` on `RateLimitError` so callers can back off rather than hammer.

---

## Folder structure (Phase 5 additions)

```
hookforge/                         (repo root — a monorepo now)
  src/                             (app — UNCHANGED except the OpenAPI metadata in api/main.py)
  scripts/
    export_openapi.py              ★ dump app.openapi() → openapi.json  (no server needed)
  openapi.json                     ★ committed contract; CI fails on drift
  sdks/
    python/                        ★ pip install hookforge
      pyproject.toml               (hatchling; [project]; requires-python >=3.9; dep: httpx)
      hookforge/                   __init__, _transport, _models/(gen), resources/, errors,
                                     webhooks, pagination, realtime, py.typed
      tests/                       unit (respx) + e2e (opt-in, docker compose)
    javascript/                    ★ npm install hookforge
      package.json                 (tsup ESM+CJS, types, sideEffects:false)
      src/                         index, transport, types(gen), resources/, errors,
                                     webhooks, pagination, realtime
      test/                        vitest + msw
  examples/                        ★ fastapi/, django/, express/, nextjs/  (send + verify)
  docs/                            ★ mkdocs.yml + site pages (quickstart, api, sdk, integrations,
                                     webhook-security, self-hosting)   [alongside the faza*.md docs]
  postman/                         ★ hookforge.postman_collection.json (generated) + environment
  LICENSE                          ★ MIT (README already claims it)
  CONTRIBUTING.md                  ★ (README already links it)
  .github/workflows/
    release-python.yml             ★ tag py-v* → build → PyPI (trusted publishing)
    release-js.yml                 ★ tag js-v* → npm publish --provenance
    docs.yml                       ★ MkDocs → GitHub Pages
    contract.yml                   ★ regenerate openapi.json, fail on drift
```

---

## Testing plan

### Unit — Python (no network; `respx` mock transport)

- **Transport:** the `Authorization: ApiKey …` header is set; base URL resolves; timeouts apply; `User-Agent` present.
- **Error mapping:** each `code`→exception (`EndpointNotFoundError`→`NotFoundError`, `DeliveryNotReplayableError`→`ConflictError`, `http_429`→`RateLimitError` with `retry_after`, `ValidationError`→`ApiValidationError`); the two unmapped-400 cases fall through to `HookforgeError` carrying `code`.
- **Retries:** 429 with `Retry-After` waits then retries; 5xx/transport retries with bounded attempts + jitter; **4xx (≠429) does not retry**; an un-keyed `events.send` is **not** retried, a keyed one **is**.
- **Idempotency:** a duplicate `events.send` surfaces `duplicate=true`.
- **Pagination:** the iterator walks `limit`/`offset` and stops on a short page.
- **Signature verify:** **golden vectors** (fixed secret/ts/body → known `v1`) pass; a tampered body, a wrong secret, and an out-of-tolerance timestamp each raise `SignatureVerificationError`.

### Unit — JavaScript (msw / mock fetch)

- The same matrix as Python (auth header, error mapping, retry/backoff, pagination), plus **verify runs in both Node and a simulated edge runtime** (Web Crypto path), and the camelCase↔snake_case mapping round-trips.

### Cross-SDK contract & signature vectors (the anti-drift gate)

- The server's `SignatureService` emits a canonical vector file; **both** SDKs verify against it, so a scheme change on any side breaks CI.
- The committed `openapi.json` is regenerated in `contract.yml`; a diff fails the build (the generated model/type layers can't silently drift from the API).

### Integration / e2e (opt-in, real API from `docker/docker-compose.yml`)

- Bring up the stack; run the Python SDK end-to-end: `auth.register` → `api_keys.create` → `endpoints.create` → `events.send` → `deliveries.list` → `deliveries.replay` (JWT client) → verify a signed payload the worker delivered to a local sink. Assert an **API-key** client's `deliveries.replay` raises `AuthenticationRequiredError` client-side (and, if forced, the server returns 403).

### Docs

- The MkDocs site builds clean in CI; Python snippets pass doctest; TS snippets compile.

---

## Dependencies

Phase 5 adds **no server runtime dependency** — the SDKs are separate packages with their own, deliberately minimal, dependency sets.

| Package / tool | Where | Status | Action |
|---|---|---|---|
| `httpx` | Python SDK runtime | ✔ (already an app dep) | Sole runtime dep of the Python SDK (sync+async from one lib) |
| `websockets` | Python SDK `[realtime]` extra | ✗ | Optional extra for `deliveries.stream()` |
| native `fetch` | JS SDK runtime | — | No HTTP dep (Node 18+/edge/browser) |
| `ws` | JS SDK optional | ✗ | Node-only realtime stream |
| `openapi-python-client` / `openapi-typescript` | dev (codegen) | ✗ | Generate the model/type layers from `openapi.json` |
| `pytest`, `respx`, `mypy`, `ruff`, `build`, `twine` | Python SDK dev | ✗ | Test + build + publish (`twine`/trusted publishing) |
| `typescript`, `tsup`, `vitest`, `msw`, `eslint`, `prettier` | JS SDK dev | ✗ | Build (ESM+CJS+types) + test |
| `mkdocs-material` | docs | ✗ | The docs site (GitHub Pages) |
| `openapi-to-postman` / `portman` | dev (Postman) | ✗ | Generate the Postman collection from `openapi.json` |

> The **app** gains nothing new. The one app-side edit (OpenAPI metadata) uses FastAPI features already present.

---

## Out of scope (don't add these now)

- **Additional-language SDKs** (Go, Ruby, PHP, Java) — Python + JS/TS ship first; the OpenAPI contract makes more languages a later, mechanical add.
- **A CLI tool** (`hookforge send …`) — nice DX, but a separate deliverable; the SDKs come first.
- **A hosted dashboard / web UI** — Phase 5 is the API-consumer surface (SDKs + docs), not a front-end app.
- **Kubernetes / Helm self-hosting** — the self-hosting docs cover Docker/VPS only; K8s/Helm manifests are **Phase 6** (erd.md §8).
- **Enforcing the per-workspace API rate limit** — it's configured (`api_max`/`api_window`) but **not wired** on the request path today; the SDK *tolerates* 429+`Retry-After`, but turning the throttle on is a server change (its phase), not this one.
- **Cursor-based pagination** — the SDK uses the existing offset paging with a documented caveat (§ *In-depth* H); cursors are a future server change.
- **A first-class realtime SDK for browsers** — the WS stream needs a JWT and is server/dashboard-oriented; the SDK ships a Node/async realtime helper, not a browser subscription library.
- **Auto-generating idempotency keys** — explicit only (Decision #9); an auto-key mode would change dedup semantics silently.

---

## Recommended implementation order

1. **Foundation** — enrich the app's OpenAPI metadata (§ *OpenAPI contract*), add `scripts/export_openapi.py`, commit `openapi.json`, stand up the monorepo dirs + `LICENSE`/`CONTRIBUTING.md`, wire `contract.yml`.
2. **Python SDK core** — transport (auth, timeout, retry/backoff), generated models, error hierarchy + mapper. Unit-test each as written.
3. **Python resources + verify** — the resource facade (`events`→`endpoints`→`deliveries`→`analytics`→`alerts`→`api_keys`→`auth`), pagination, then `webhooks.verify` against golden vectors.
4. **Python realtime (optional extra)** — `AsyncHookforge.deliveries.stream()` behind `[realtime]`, JWT-gated.
5. **Python release** — `pyproject` build metadata + `release-python.yml` (PyPI trusted publishing) + e2e against docker compose.
6. **JS/TS SDK** — mirror steps 2–4 (transport → types → resources → verify → realtime), then `release-js.yml`.
7. **Cross-SDK contract tests** — shared signature vectors + the `openapi.json` drift gate.
8. **Docs + examples + Postman** — MkDocs site, the four framework examples (send + verify), the generated Postman collection, `docs.yml`, README rewrite.

---

## What we learn

- **SDK design patterns** — resource-oriented facades, sync+async from one core, typed error hierarchies, ergonomic vs generated surfaces.
- **The hybrid codegen boundary** — generate the drift-prone models from OpenAPI, hand-write the DX, gate drift in CI.
- **Package publishing** — PyPI (trusted publishing / `twine`) and npm (provenance), SemVer independent of the server, first-ever release tags.
- **Client-side resilience** — safe retries (idempotent-only), backoff + jitter, honoring `Retry-After`, leaning on the server's idempotency UK.
- **Webhook signature verification, done right** — HMAC-SHA256, constant-time compare, timestamp tolerance, and the raw-body pitfall across frameworks.
- **Capability-honest clients** — modeling the API-key vs JWT split (replay, live stream) instead of surfacing bare 403s.
- **Technical writing / DX** — Quick Start, API + SDK reference, framework integrations, and teaching at-least-once dedup next to the verify helper.
- **OpenAPI as a contract artifact** — one exported spec driving two SDKs and a Postman collection, kept honest by a drift check.
