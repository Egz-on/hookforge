# Phase 3 — Endpoints & Deliveries (Weeks 7-12)

> **Goal:** Developers can manage endpoints (CRUD, event-type subscriptions, one-time secret reveal), send test events, and browse deliveries with the full append-only attempt timeline.

---

## What we're building

The first data-heavy surface of the dashboard — the frontend twin of the backend's webhook engine (backend faza3.md). The API client, Zod edge, mappers, and TanStack Query layer that turn the FastAPI contract into a calm operator console: endpoints you register and subscribe to event types, a panel to fire a test event, and a deliveries board where every attempt is auditable. No realtime yet — this phase reads the engine over plain HTTP; the live "wire" is Phase 4.

By the end of this phase, the dashboard must let a developer:

1. list, create, edit, and delete endpoints, scoped to the active workspace (`GET/POST/PATCH/DELETE /api/v1/endpoints`);
2. edit an endpoint's **event-type subscriptions** (`resource.action`) with client-side format validation mirroring the backend `EventType` VO;
3. see the signing **secret exactly once**, at create time (`EndpointCreatedResponse.secret`) — never on read, never refetchable;
4. read SSRF-safe URL guidance in the form, and see the server's 422 rejection mapped back to the `url` field;
5. send a test event with `event_type` + JSON `payload` + optional `idempotency_key` (`POST /events/send`) and distinguish **new dispatch (202)** from **idempotency hit (200)**;
6. browse a paginated, filterable deliveries list with status pills, and open a delivery to see its **append-only `DeliveryAttempt` timeline**, `next_retry_at`, and the delivery state machine visualized.

---

## Before you start — current state

This is greenfield frontend work: Phase 3 is the third frontend phase and builds **only** on what Phase 1 (Foundation & Design System) and Phase 2 (Auth & App Shell) delivered. The backend contract it consumes already exists in [`openapi.json`](../../openapi.json) — verify shapes there, not from memory. The rows below are the contract the frontend must honor.

| State | Status | What remains for Phase 3 |
|---|---|---|
| `EndpointResponse` omits `secret`; `EndpointCreatedResponse` includes it | ✔ Backend contract (openapi.json) | The frontend must reveal the secret **once** from the create response and never write it to cache |
| `EndpointCreate.event_types` is a free `string[]` (`resource.action`, ≤100, each ≤255) — no catalog endpoint exists | ✔ Contract | A free-entry subscription editor with client-side format validation; server is authoritative |
| Endpoint URL SSRF/scheme rules enforced **server-side** (loopback/link-local/private blocked → 422) | ✔ Backend (faza3.md §E) | Surface guidance in the form; map the 422 to the `url` field — the browser must **not** fetch the URL itself |
| `EventSendResponse` = `{message_id, delivery_ids[], duplicate}`; **202** on new dispatch, **200** on idempotency hit | ✔ Contract | The send panel must read the HTTP status, not only the body, to tell new vs duplicate |
| `DeliveryStatusFilter` enum = `pending / success / dead_letter` only; `DeliveryResponse.status` is a free string | ✔ Contract | The filter offers 3 values; the row/detail derive the 5 UI pills (incl. `retrying`, `failed`) in a mapper |
| `GET /deliveries` = offset/limit (`limit`≤200 default 50, `offset`), returns a bare array (no total, no cursor) | ✔ Contract | Offset pagination via `useInfiniteQuery`; `hasNextPage` inferred from `page.length === limit` |
| `DeliveryResponse` has **no** `event_type`/`payload` — only `webhook_message_id`, `endpoint_id`, status, counters | ✔ Contract | Rows show the endpoint (resolved from the endpoints cache); event name is not renderable this phase |
| Delivery detail split: `GET /deliveries/{id}` + `GET /deliveries/{id}/attempts` (append-only log) | ✔ Contract | Two queries — the detail (read model) and the attempts (log), mirroring the backend aggregate+log split |

### Frontend that already exists (from Phase 2 — don't recreate it)

Several pieces Phase 3 leans on were built in Phase 1/2. Phase 3 **extends** them; it does not rebuild them.

| Asset | Where | What remains for Phase 3 |
|---|---|---|
| "Signal Room" tokens + UI primitives (`Button`, `Panel`, `StatusPill`, `Table`, `Tabs`, `Dialog`, `Input`, `Toast`) | `components/ui/*` (delivered in Phase 1 — reference) | Compose them into feature views; add no new primitive unless a gap appears |
| Typed fetcher + JWT access/refresh, `Authorization: Bearer` injection, 401→refresh→retry | `lib/api/fetcher.ts`, `lib/api/auth-refresh.ts` (delivered in Phase 2 — reference) | Call it from the new endpoint/delivery client methods; pass through the HTTP **status** (needed for 200 vs 202) |
| `openapi-typescript` generated types + codegen script | `lib/api/generated.ts` (delivered in Phase 1 — reference) | Re-run codegen so the new paths' operation types are current; wrap them, don't leak them upward |
| TanStack Query `QueryClientProvider` + devtools, base `queryClient` defaults | `app/providers.tsx`, `lib/api/query-client.ts` (delivered in Phase 2 — reference) | Add the endpoint/delivery query-key factories, queries, and optimistic mutations on top |
| Zod edge-validation pattern + a first schema (`me`/session) | `lib/api/schemas/*` (delivered in Phase 2 — reference) | Add the endpoint/delivery/event schemas; parse every response before it enters the cache |
| Workspace context + protected `(dashboard)` segment + `middleware.ts` | `app/(dashboard)/layout.tsx`, `middleware.ts`, `features/auth/*` (delivered in Phase 2 — reference) | Nest the new routes under the guarded segment; read the active workspace from context |
| Command palette (⌘K) shell | `features/command-palette/*` (delivered in Phase 2 — reference) | Register "Send test event", "Go to deliveries", "New endpoint" actions |

---

## Architecture decisions

The decisions that shape this phase. The reasoning is the point — it rests on [`overview.md`](overview.md) (the dependency rule + Signal Room) and the backend contract in `openapi.json`.

| # | Decision | Choice | Reasoning |
|---|---|---|---|
| 1 | Server state ownership | TanStack Query is the single owner of endpoint/delivery state — no duplication into local/global state | Deliveries and endpoints are **server-owned**; caching + invalidation is the correct model. Mirrors overview.md B-layer ("hooks conduct, components render") |
| 2 | Runtime validation | **Zod parses every response** at the C-layer edge before it enters the cache | Zod is the Pydantic analog (overview.md C). A contract drift becomes a caught, localized error — not a runtime crash deep in a component reading `undefined.status` |
| 3 | Anti-corruption mappers | `DTO → view-model` mappers in `lib/domain`; components never see a generated SDK type | Keeps the openapi shape from leaking upward (overview.md dependency rule). The mapper is where the UI's derived fields (e.g. the `retrying` pill) are computed once and tested |
| 4 | The delivery status model | Backend statuses (`pending/success/failed/dead_letter`) map to **5 UI pills**; `retrying` is **derived**, not a server value | The backend has no `retrying` status — a delivery in backoff is `pending` with `attempt_count ≥ 1` and a future `next_retry_at` (backend faza3 state machine). The derivation lives in one mapper, not scattered in components |
| 5 | Secret handling | The create-response `secret` lives **only** in local component state inside the reveal dialog — never in the query cache, URL, or storage | The query cache is serialized (devtools, potential persistence). A secret in cache would outlive the modal. It matches the backend contract: never refetchable (§ *Secret one-time reveal*) |
| 6 | Deliveries pagination | `useInfiniteQuery` over offset/limit; `hasNextPage = lastPage.length === limit` | The contract returns a bare array with **no total and no cursor** (openapi `GET /deliveries`). Offset is the only tool available; a count endpoint is Phase 4 territory |
| 7 | Optimistic writes | **Endpoints** create/update/delete are optimistic with rollback; **deliveries** are read-only, never optimistic | Endpoint mutations are user-owned, low-contention, and safe to reflect instantly. Deliveries are engine truth — an optimistic delivery would fabricate state the server owns |
| 8 | Query-key factories | `endpointKeys` / `deliveryKeys` factories are the only source of keys | String-keyed invalidation drift is a classic cache bug. Filters are part of the delivery list key so a filter change is a new query, not a mutation of the old one |
| 9 | No realtime this phase | Deliveries are read via query with a modest `staleTime` + manual refresh; the WebSocket "wire" is Phase 4 | Keep complexity out (overview.md: "never pull complexity forward"). The polling story is a deliberate placeholder the WS layer replaces cleanly |
| 10 | Event-type editor | Free-entry token input with client-side `resource.action` validation; server is authoritative | No catalog endpoint exists (openapi). The client validation mirrors the backend `EventType` VO for fast feedback; the 422 is still mapped back if the server disagrees |
| 11 | SSRF guidance is advisory | The form shows guidance and maps the server 422 to the `url` field; the browser **never** fetches the endpoint URL | Fetching a user-supplied URL from the client is its own SSRF/CORS vector. The server is the authority (backend faza3 §E); the UI only educates and reports |
| 12 | Idempotency in the test panel | Optional key with a UI-suggested UUIDv4; the panel reads 202 vs 200 to label new vs duplicate | Teaches the idempotency contract and lets a developer re-fire safely. The distinction is carried by the **HTTP status**, so the fetcher must expose it |

---

## Expanded checklist

Plan for code that does **not** exist yet — items are `- [ ]`. Assets owned by earlier phases are marked "(delivered in Phase 2 — reference)".

### A. UI / Components

- [x] `EndpointList` + `EndpointRow` — url, `StatusPill` (active/inactive), a **failure-count** badge that warns as it approaches the deactivation threshold
- [x] `EndpointForm` — `url` field (with `SsrfHint`), `EventTypeSubscriptionEditor`, optional `secret` field (with "leave blank to auto-generate")
- [x] `EventTypeSubscriptionEditor` — token/tag input; each token validated `^[a-z0-9_]+(\.[a-z0-9_]+)+$`; dedupe; ≤100 items; keyboard add/remove
- [x] `SecretRevealDialog` — one-time reveal, copy-to-clipboard, a hard "You will not see this again" confirm; wipes the value on close
- [x] `SendTestEventPanel` — `event_type` input, monospaced JSON `payload` editor (textarea + parse/validate), optional idempotency-key field with a "generate" affordance, a result banner (202 vs 200)
- [x] `DeliveryList` + `DeliveryRow` — `StatusPill` (5 states), endpoint label (resolved from cache), `tabular-nums` for latency/attempts, relative `next_retry_at`
- [x] `DeliveryFilters` — status select (3 values), endpoint select, `since`/`until` range; reflects/reads URL search params
- [x] `DeliveryDetail` — header (status, counters, `next_retry_at`, `completed_at`) + `DeliveryStateDiagram` highlighting the current derived state
- [x] `AttemptTimeline` + `AttemptRow` — attempt number, http status, latency, `attempted_at`, a `<details>` disclosure for the **truncated** `response_body` rendered as plain text
- [x] `LoadMore` / infinite-scroll sentinel for the deliveries list
- [x] `StatusPill`, `Table`, `Dialog`, `Toast`, `Input`, `Panel` (delivered in Phase 1 — reference)

### B. Features / State

- [x] `endpointKeys` / `deliveryKeys` query-key factories
- [x] `useEndpoints()` / `useEndpoint(id)` queries; `useEndpointsMap()` selector (id → url) to label delivery rows
- [x] `useCreateEndpoint()` — optimistic insert; `onSuccess` opens `SecretRevealDialog` with the response secret, then invalidates the list
- [x] `useUpdateEndpoint(id)` / `useDeleteEndpoint(id)` — optimistic patch/remove with snapshot rollback; invalidate list + detail
- [x] `useSendTestEvent()` — mutation with **no cache write**; returns `{ accepted: boolean, duplicate, messageId, deliveryIds }`
- [x] `useDeliveries(filters)` — `useInfiniteQuery`; `getNextPageParam` from offset math; key includes the filters
- [x] `useDelivery(id)` + `useDeliveryAttempts(id)` — the read model and the append-only log, fetched separately
- [x] View-model logic: `toDeliveryVM`, `deriveDeliveryState`, `toEndpointVM`, `toAttemptVM` (unit tested; see E)
- [x] `QueryClientProvider` + defaults (delivered in Phase 2 — reference)

### C. Data / API

- [x] Re-run `openapi-typescript`; wrap the new operations behind hand-written client methods (no generated type leaks upward)
- [x] `lib/api/endpoints.ts` — `listEndpoints`, `getEndpoint`, `createEndpoint`, `updateEndpoint`, `deleteEndpoint`
- [x] `lib/api/deliveries.ts` — `listDeliveries(query)`, `getDelivery`, `listDeliveryAttempts`
- [x] `lib/api/events.ts` — `sendEvent(body)` returning body **plus** the HTTP status (for 200 vs 202)
- [x] Zod schemas (`lib/api/schemas/`): `EndpointResponseSchema`, `EndpointCreatedResponseSchema`, `EndpointCreateSchema`, `EndpointUpdateSchema`, `EventSendRequestSchema`, `EventSendResponseSchema`, `DeliveryResponseSchema`, `DeliveryAttemptResponseSchema`, `DeliveryStatusFilterSchema`
- [x] `lib/domain/` types + mappers: `EndpointVM`, `DeliveryVM`, `AttemptVM`, `DeliveryState` union, `SecretReveal`
- [x] Typed fetcher + JWT refresh (delivered in Phase 2 — reference)

### D. Routing / App

- [x] `app/(dashboard)/endpoints/page.tsx` — list; create/edit via dialog or nested route
- [x] `app/(dashboard)/endpoints/[id]/page.tsx` — detail/edit
- [x] `app/(dashboard)/deliveries/page.tsx` — list; filters bound to `searchParams` (shareable URLs)
- [x] `app/(dashboard)/deliveries/[id]/page.tsx` — detail + attempts timeline
- [x] Route metadata (titles), loading/error boundaries per segment
- [x] ⌘K actions: "New endpoint", "Send test event", "Go to deliveries"
- [x] `middleware.ts` auth guard + workspace context (delivered in Phase 2 — reference)

### E. Tests

- [x] Unit (Vitest + Testing Library, MSW/fakes) — see the Testing plan
- [x] E2E (Playwright) + axe on every new route — see the Testing plan

---

## Detailed flows

### Create endpoint → one-time secret reveal (optimistic)

```
EndpointForm submit
        │  { url, event_types[], secret? }   ← Zod EndpointCreateSchema (client)
        ▼
  useCreateEndpoint.mutate
        ├── onMutate: cancel list query, snapshot, insert optimistic row (temp id, secret redacted)
        │
        ▼
  POST /api/v1/endpoints            (fetcher + Bearer access token)
        ├── 422 → onError: rollback to snapshot, map field errors (url / event_types) → form
        └── 201 EndpointCreatedResponse
                │  ← Zod EndpointCreatedResponseSchema (secret present)
                ▼
          onSuccess:
            ├── replace optimistic row with server row (real id, created_at)  → invalidate list
            └── open SecretRevealDialog(secret)   ← held in local state ONLY, never cached
                        │
                        ▼
                  copy / confirm "won't see again" → close → value wiped
```

> **Note:** the secret is present **only** on the 201 body. Every later read (`GET`, list, `PATCH`) omits it, so once the dialog closes the value is unrecoverable by design — the UI must make that consequence explicit before the user dismisses.

### Send test event → 202 vs 200

```
SendTestEventPanel submit
        │  { event_type, payload (parsed JSON), idempotency_key? }
        ▼
  useSendTestEvent.mutate → POST /api/v1/events/send
        ├── 202 EventSendResponse (duplicate=false)  → banner: "Accepted — N deliveries queued"
        └── 200 EventSendResponse (duplicate=true)   → banner: "Duplicate — returned existing message"
              (no cache write; the deliveries list is invalidated so the new deliveries surface on next view)
```

### Browse deliveries → detail → attempt timeline

```
/deliveries?status=pending&endpoint_id=…&since=…   ← searchParams are the source of truth
        ▼
  useDeliveries(filters)  → useInfiniteQuery(GET /deliveries?…&limit=50&offset=N)
        │  each row: DeliveryVM (endpoint label from cache, derived pill)
        ▼  (click row)
  /deliveries/[id]
        ├── useDelivery(id)          → GET /deliveries/{id}          (read model)
        └── useDeliveryAttempts(id)  → GET /deliveries/{id}/attempts (append-only log)
                ▼
          AttemptTimeline: #1 502 (128ms) · #2 timeout (—) · #3 200 (94ms) …
          response_body rendered as PLAIN TEXT inside <pre> (never HTML)
```

### The delivery state, as the UI derives it

```mermaid
stateDiagram-v2
    [*] --> queued: pending, attempt_count = 0
    queued --> retrying: pending, attempt_count >= 1, next_retry_at in future
    queued --> success: status = success
    queued --> failed: status = failed (transient)
    retrying --> success: status = success
    retrying --> dead_letter: status = dead_letter
    failed --> dead_letter: status = dead_letter
    success --> [*]
    dead_letter --> [*]
```

> **Why derived:** the server never sends `retrying` (backend faza3 has `pending/success/failed/dead_letter`). `queued` and `retrying` are both the backend `pending` status — split by `attempt_count`/`next_retry_at`. The mapper owns this so the rule is defined and tested once (§ *In-depth clarifications A*).

### Optimistic create — sequence

```mermaid
sequenceDiagram
    participant C as EndpointForm (A)
    participant M as useCreateEndpoint (B)
    participant Q as QueryCache
    participant API as lib/api + Zod (C)
    C->>M: mutate({url, event_types, secret?})
    M->>Q: onMutate — cancel, snapshot, insert optimistic row
    M->>API: POST /endpoints
    alt 201 Created
        API-->>M: EndpointCreatedResponse (Zod-parsed, secret)
        M->>Q: replace temp row → server row, invalidate list
        M-->>C: onSuccess → open SecretRevealDialog(secret)
    else 422
        API-->>M: validation error
        M->>Q: rollback to snapshot
        M-->>C: field errors → url / event_types
    end
```

---

## Delivery status model — pills, filters, and the derived states

The backend persists four statuses; the console shows five pills. The mapping is the frontend's "read model", analogous to the backend's aggregate-vs-log split.

| UI pill | Token (CSS var) | Derived from `DeliveryResponse` | Meaning |
|---|---|---|---|
| pending | `--status-pending` (blue) | `status = pending` **and** `attempt_count = 0` | Queued, not yet attempted |
| retrying | `--status-retrying` (amber) | `status = pending` **and** `attempt_count ≥ 1` **and** `next_retry_at` in the future | In exponential backoff between attempts |
| success | `--status-success` (green) | `status = success` | Delivered (2xx), `completed_at` set |
| failed | `--status-failed` (red) | `status = failed` | Transient — a just-failed attempt before the engine schedules a retry or dead-letters |
| dead-letter | `--status-failed` (red, distinct label) | `status = dead_letter` | Exhausted all retries — terminal |

> **Filter vs display asymmetry:** the `DeliveryStatusFilter` query enum accepts only `pending / success / dead_letter` (openapi). So the **filter** offers three stable, queryable states, while a **row/detail** can render all five (including the momentary `failed` and the derived `retrying`). The UI must not offer `retrying`/`failed` as filter options — the server can't query them.

> **Accessibility:** every pill carries a text label, not color alone (WCAG, color-blind safety). Latency, attempt numbers, and http status render with `tabular-nums`.

---

## UI / Components layer

Presentational only — no fetching, no rules. Data arrives as view-models via props.

| Component | Props (shape) | Notes |
|---|---|---|
| `EndpointList` / `EndpointRow` | `endpoints: EndpointVM[]`, `onEdit`, `onDelete` | `StatusPill` for active/inactive; failure-count badge turns warning near threshold |
| `EndpointForm` | `initial?: EndpointVM`, `mode: 'create' \| 'edit'`, `onSubmit`, `errors` | Hosts `EventTypeSubscriptionEditor` + `SsrfHint`; secret field only in create mode |
| `EventTypeSubscriptionEditor` | `value: string[]`, `onChange` | Token input; per-token `resource.action` validation; dedupe; ≤100 |
| `SecretRevealDialog` | `secret: string`, `open`, `onClose` | Copy button, "won't see again" confirm, focus-trapped, value wiped on close |
| `SendTestEventPanel` | `endpoints: EndpointVM[]`, `onSend`, `result?` | JSON payload editor (textarea), idempotency-key field + "generate", 202/200 banner |
| `DeliveryFilters` | `value: DeliveryFilters`, `onChange`, `endpoints` | Status select (3), endpoint select, date range; mirrors URL search params |
| `DeliveryList` / `DeliveryRow` | `deliveries: DeliveryVM[]`, `endpointLabel` | 5-state `StatusPill`, `tabular-nums`, relative `next_retry_at` |
| `DeliveryDetail` | `delivery: DeliveryVM` | Header counters + `DeliveryStateDiagram` |
| `DeliveryStateDiagram` | `state: DeliveryState` | Static SVG of the state machine, current node highlighted |
| `AttemptTimeline` / `AttemptRow` | `attempts: AttemptVM[]` | Append-only; `<details>` for the plain-text truncated `response_body` |
| `LoadMore` | `hasNextPage`, `isFetching`, `onLoadMore` | Sentinel / button for offset pagination |

---

## Features / State layer

Hooks conduct; components render. All keys come from the factories.

```ts
export const endpointKeys = {
  all: ['endpoints'] as const,
  list: () => [...endpointKeys.all, 'list'] as const,
  detail: (id: string) => [...endpointKeys.all, 'detail', id] as const,
};
export const deliveryKeys = {
  all: ['deliveries'] as const,
  list: (f: DeliveryFilters) => [...deliveryKeys.all, 'list', f] as const,
  detail: (id: string) => [...deliveryKeys.all, 'detail', id] as const,
  attempts: (id: string) => [...deliveryKeys.all, 'attempts', id] as const,
};
```

| Hook | Kind | Key → invalidates |
|---|---|---|
| `useEndpoints()` | query | `endpointKeys.list()` |
| `useEndpoint(id)` | query | `endpointKeys.detail(id)` |
| `useEndpointsMap()` | query + `select` | derives `Map<id, url>` from the list for delivery-row labels |
| `useCreateEndpoint()` | mutation (optimistic) | insert temp row → on success invalidate `list`, open reveal dialog |
| `useUpdateEndpoint(id)` | mutation (optimistic) | patch row → invalidate `list` + `detail(id)` |
| `useDeleteEndpoint(id)` | mutation (optimistic) | remove row → invalidate `list` |
| `useSendTestEvent()` | mutation (no cache write) | on success invalidate `deliveryKeys.all` |
| `useDeliveries(filters)` | `useInfiniteQuery` | `deliveryKeys.list(filters)`; `getNextPageParam` from offset |
| `useDelivery(id)` | query | `deliveryKeys.detail(id)` |
| `useDeliveryAttempts(id)` | query | `deliveryKeys.attempts(id)` |

> **Why the filters are in the key:** a filter change must be a *new* query with its own cache entry, not an in-place mutation of the previous result — otherwise going "back" to a prior filter refetches instead of hitting a warm cache, and race conditions between overlapping filter changes are possible.

---

## Data / API layer

The only layer that speaks HTTP. Each method calls the Phase 2 fetcher, then **Zod-parses** the body before returning a domain view-model. Generated types stay inside this layer.

| Method | HTTP | Zod schema (parse at edge) | Returns (mapped) |
|---|---|---|---|
| `listEndpoints()` | `GET /endpoints` | `z.array(EndpointResponseSchema)` | `EndpointVM[]` |
| `getEndpoint(id)` | `GET /endpoints/{id}` | `EndpointResponseSchema` | `EndpointVM` |
| `createEndpoint(body)` | `POST /endpoints` | `EndpointCreatedResponseSchema` | `{ endpoint: EndpointVM, secret: string }` |
| `updateEndpoint(id, patch)` | `PATCH /endpoints/{id}` | `EndpointResponseSchema` | `EndpointVM` (never a secret) |
| `deleteEndpoint(id)` | `DELETE /endpoints/{id}` | — (204) | `void` |
| `sendEvent(body)` | `POST /events/send` | `EventSendResponseSchema` | `{ ...body, accepted: status === 202 }` |
| `listDeliveries(query)` | `GET /deliveries` | `z.array(DeliveryResponseSchema)` | `DeliveryVM[]` |
| `getDelivery(id)` | `GET /deliveries/{id}` | `DeliveryResponseSchema` | `DeliveryVM` |
| `listDeliveryAttempts(id)` | `GET /deliveries/{id}/attempts` | `z.array(DeliveryAttemptResponseSchema)` | `AttemptVM[]` |

**Zod schemas** (the runtime edge — must match `openapi.json` exactly):

| Schema | Fields (from contract) |
|---|---|
| `EndpointResponseSchema` | `id` uuid, `url` str, `event_types` str[], `is_active` bool, `failure_count` int, `created_at` datetime — **no** `secret` |
| `EndpointCreatedResponseSchema` | `EndpointResponse` **+** `secret` str (present only here) |
| `EndpointCreateSchema` | `url` (1..2048), `event_types` str[], `secret?` (16..256) |
| `EndpointUpdateSchema` | `url?`, `event_types?` (≤100, each ≤255), `is_active?` — all optional |
| `EventSendRequestSchema` | `event_type` (1..255), `payload` object, `idempotency_key?` (1..255) |
| `EventSendResponseSchema` | `message_id` uuid, `delivery_ids` uuid[], `duplicate` bool |
| `DeliveryResponseSchema` | `id`, `webhook_message_id`, `endpoint_id`, `status` str, `attempt_count` int, `next_retry_at` datetime\|null, `completed_at` \|null, `last_http_status` \|null, `last_latency_ms` \|null |
| `DeliveryAttemptResponseSchema` | `id`, `message_delivery_id`, `attempt_number`, `status`, `http_status_code`\|null, `response_body`\|null, `latency_ms`\|null, `attempted_at` |
| `DeliveryStatusFilterSchema` | `z.enum(['pending','success','dead_letter'])` |

**Mappers** (`lib/domain`, anti-corruption — the only place derived UI fields are computed):

- `toEndpointVM(dto)` → `EndpointVM` (url, subscriptions, active, failure ratio).
- `deriveDeliveryState(dto)` → `DeliveryState` (the 5-pill logic in the § *Delivery status model* table).
- `toDeliveryVM(dto)` → `DeliveryVM` (+ `state`, formatted latency via `Intl.NumberFormat`, relative time via `Intl.RelativeTimeFormat`).
- `toAttemptVM(dto)` → `AttemptVM` (attempt #, http status, latency, `response_body` untouched but flagged as plain-text-only).

> **No SDK leak:** components import from `lib/domain`, never from `lib/api/generated.ts`. If the contract changes shape, only the schema + mapper change — the UI is insulated (overview.md dependency rule).

---

## Secret one-time reveal — the create-response contract

The signing secret exists on the wire in exactly one place: the **201** `EndpointCreatedResponse.secret`. Every subsequent read (`GET /endpoints`, `GET /endpoints/{id}`, `PATCH`) returns `EndpointResponse`, which has no `secret` field. The frontend honors that contract mechanically:

1. `createEndpoint` returns `{ endpoint, secret }`; the mutation passes `secret` to `SecretRevealDialog` **only** as a transient argument.
2. The secret is **never** written into the query cache, never placed in a URL, never persisted to `localStorage`/`sessionStorage`.
3. The dialog holds it in local React state; on close (or unmount) the value is dropped and cannot be recovered — the developer must copy it first.
4. A "You won't be able to see this again" confirmation gates dismissal, and the copy control uses `navigator.clipboard` (never a hidden input reflected in the DOM long-term).

> **Why not stash it "just in case":** the query cache is inspectable in devtools and can be serialized/persisted by future features. A secret placed there would outlive its modal and widen the blast radius. Matching the backend's non-refetchable contract is the *stronger* security property, and the UI surfaces the consequence rather than hiding it.

---

## Routing / App layer

New routes live under the Phase 2 `(dashboard)` segment, already guarded by `middleware.ts` and wrapped in workspace context.

| Route | File | Guard | Notes |
|---|---|---|---|
| `/endpoints` | `app/(dashboard)/endpoints/page.tsx` | Phase 2 middleware + workspace ctx | List; create/edit via `Dialog` |
| `/endpoints/[id]` | `app/(dashboard)/endpoints/[id]/page.tsx` | same | Detail/edit; delete with confirm |
| `/deliveries` | `app/(dashboard)/deliveries/page.tsx` | same | Filters bound to `searchParams` |
| `/deliveries/[id]` | `app/(dashboard)/deliveries/[id]/page.tsx` | same | Detail + attempts timeline |

> **URL as state:** delivery filters (`status`, `endpoint_id`, `since`, `until`) live in the URL so a filtered view is shareable and survives reload. `searchParams` are **untrusted input** — parse them through `DeliveryStatusFilterSchema` + a filters Zod schema before building the query key, so a crafted `?status=<script>` can never reach the API or a component.

---

## Accessibility & security — notes

- **`SecretRevealDialog`**: focus-trapped (Radix `Dialog` from Phase 1), initial focus on Copy, `Esc`/overlay close, an `aria-live="polite"` announcement of the one-time warning; the value is wiped on close.
- **Untrusted remote strings**: `response_body` (and any endpoint URL echoed back) are rendered as **plain text** in `<pre>`/`<code>` — never via `dangerouslySetInnerHTML`. Server truncates it; the client caps render length again as defense-in-depth.
- **JSON payload editor**: parsed with `JSON.parse` in a `try/catch`, never `eval`; invalid JSON blocks submit with an inline error.
- **Secret storage**: never in URL, query cache, or web storage (§ *Secret one-time reveal*).
- **SSRF**: the browser never fetches the user-supplied endpoint URL; the `SsrfHint` educates (no loopback/link-local/private/metadata IPs), and the server's 422 is mapped to the `url` field.
- **Search-param validation**: every filter is Zod-parsed before use; the status filter is constrained to the 3-value enum the server can query.
- **Status semantics**: pills convey state with text + shape + color, not color alone (WCAG AA); all interactive targets ≥44px; one visible focus ring (Signal Room token).
- **Auth**: all calls ride the Phase 2 fetcher (Bearer access token, transparent refresh on 401); nothing in this phase needs a new auth path.

---

## In-depth clarifications — design decisions

### A) Why `retrying` is derived, not trusted from the server

The backend delivery state machine emits `pending → success | failed`, then `failed → pending (schedule_retry) | dead_letter` (backend faza3). A delivery "in retry" is therefore **`pending` again**, now with `attempt_count ≥ 1` and a future `next_retry_at`. There is no `retrying` status on the wire. If each component invented its own check, the definition would drift. Instead `deriveDeliveryState` owns the single rule: `pending & attempt_count == 0 → queued/pending`; `pending & attempt_count ≥ 1 & next_retry_at > now → retrying`; `failed → failed`; `dead_letter → dead-letter`; `success → success`. One function, fully unit-tested at the boundaries.

### B) Why the secret never touches the query cache

TanStack Query's cache is a shared, inspectable, serializable store. A secret written there would be visible in devtools, could be persisted by a future "offline" feature, and would outlive the modal that showed it. Holding it in local component state that unmounts with the dialog bounds its lifetime to the interaction. The trade-off — if the user dismisses without copying, it is gone — is not a bug; it is the same non-refetchable guarantee the backend gives, made explicit with a hard confirm.

### C) Optimistic endpoints, read-only deliveries

An optimistic create inserts a temp row (temp id, redacted secret) so the list feels instant; `onSuccess` swaps in the real server row (real id + `created_at`), `onError` rolls back to the snapshot. This is safe because endpoints are user-owned and low-contention. Deliveries are the opposite: the engine owns their truth, `next_retry_at` ticks on the server, and `attempt_count` advances asynchronously. Optimistically mutating a delivery would fabricate state we don't control — so deliveries are strictly read + invalidate.

### D) Offset pagination without a total

`GET /deliveries` returns a bare array — no `total`, no cursor (openapi). `useInfiniteQuery` computes the next offset as `pages.flat().length`, and `hasNextPage` is `lastPage.length === limit`. The known edge case: when the final page holds *exactly* `limit` rows, one extra empty fetch happens before `hasNextPage` flips false — acceptable, and cheaper than adding a count round-trip. A real total/cursor is Phase 4 territory (it pairs with the live feed).

### E) The event type is not on a delivery row

`DeliveryResponse` exposes `webhook_message_id` and `endpoint_id` but **not** `event_type` or `payload`, and there is no `GET /messages/{id}` in the contract. Rather than fire an N+1 lookup or invent a name, Phase 3 rows show the **endpoint** (resolved from the already-cached endpoints list via `useEndpointsMap`) plus status/counters. Surfacing the event name is deferred until the contract offers a message read (noted in Out of scope).

### F) Two requests for one delivery detail

The detail view issues `GET /deliveries/{id}` (the mutable read model) and `GET /deliveries/{id}/attempts` (the append-only log) as separate queries, fetched when the timeline mounts. This mirrors the backend aggregate+log split, keeps the list query light (no attempts eagerly loaded), and lets the attempts refetch independently when the delivery is re-opened.

---

## Folder structure (Phase 3 additions)

```
app/
  (dashboard)/
    endpoints/
      page.tsx                    ★ list + create/edit dialog
      [id]/page.tsx               ★ endpoint detail/edit
    deliveries/
      page.tsx                    ★ filterable list (searchParams-bound)
      [id]/page.tsx               ★ delivery detail + attempts
components/ui/                     (Phase 1 primitives — reference)
features/
  endpoints/
    components/                    ★ EndpointList, EndpointForm, EventTypeSubscriptionEditor,
                                  ★ SecretRevealDialog, SsrfHint, SendTestEventPanel
    hooks/                        ★ useEndpoints, useEndpoint, useCreateEndpoint,
                                  ★ useUpdateEndpoint, useDeleteEndpoint, useSendTestEvent
    keys.ts                       ★ endpointKeys
  deliveries/
    components/                   ★ DeliveryList, DeliveryFilters, DeliveryDetail,
                                  ★ DeliveryStateDiagram, AttemptTimeline
    hooks/                        ★ useDeliveries, useDelivery, useDeliveryAttempts
    keys.ts                       ★ deliveryKeys
lib/
  api/
    endpoints.ts                  ★ client methods
    deliveries.ts                 ★ client methods
    events.ts                     ★ sendEvent (status-aware)
    schemas/                      ★ endpoint/delivery/event Zod schemas
    generated.ts                  (Phase 1 codegen — re-run)
  domain/
    endpoint.ts                   ★ EndpointVM + mapper
    delivery.ts                   ★ DeliveryVM, DeliveryState, deriveDeliveryState, toAttemptVM
```

---

## Testing plan

### Unit (Vitest + Testing Library, fakes/MSW)

- `deriveDeliveryState`: boundary cases — `pending`+`attempt_count=0` → `pending`; `pending`+`attempt_count=1`+future `next_retry_at` → `retrying`; `pending`+past `next_retry_at` → `pending`; `failed` → `failed`; `dead_letter` → `dead-letter`; `success` → `success`.
- Zod edges: `DeliveryResponseSchema` accepts `null` for `next_retry_at`/`completed_at`/`last_*`; rejects a missing required key; `EndpointResponseSchema` rejects a payload that carries `secret` mistakenly (contract guard) — or at least does not surface it upward.
- `SecretRevealDialog`: renders the secret, copy calls `navigator.clipboard`, the value is not present anywhere in the query cache, and it is wiped from the DOM on close.
- `useCreateEndpoint`: optimistic row appears immediately; on MSW 422 the row is rolled back and field errors map to `url`/`event_types`; on 201 the reveal dialog opens with the response secret.
- `useSendTestEvent`: MSW 202 → banner "Accepted"; MSW 200 → banner "Duplicate"; asserts the panel reads the **status**, not just `duplicate`.
- `EventTypeSubscriptionEditor`: rejects `foo` (no dot), accepts `order.created`, dedupes, blocks the 101st token.
- `useDeliveries`: `hasNextPage` true when a page returns exactly `limit` rows, false when fewer; changing filters produces a new cache entry (new key).
- `AttemptRow`: a `response_body` containing `<img onerror=…>` renders as literal text (no HTML execution).

### E2E / Integration (Playwright, axe)

- Create an endpoint → secret dialog appears once → reload the page → the secret is gone and the endpoint shows no secret anywhere.
- Edit subscriptions on an existing endpoint → the new event types persist after refresh.
- Send a test event with a JSON payload → see the 202 "accepted" banner; re-send with the same `idempotency_key` → see the 200 "duplicate" banner.
- Browse deliveries, apply a status + endpoint filter → the URL reflects the filter and is reloadable → open a delivery → the attempt timeline lists attempts oldest-first with http status + latency.
- Keyboard-only path: create an endpoint end-to-end with no mouse; focus is trapped in the secret dialog and returns to the trigger on close.
- `axe` runs clean on `/endpoints`, `/endpoints/[id]`, `/deliveries`, `/deliveries/[id]`.

---

## Dependencies

| Package | Status | Action |
|---|---|---|
| `@tanstack/react-query` | ✔ present (Phase 2) | Add the endpoint/delivery queries + optimistic mutations |
| `zod` | ✔ present (Phase 2) | Add the endpoint/delivery/event schemas |
| `openapi-typescript` | ✔ present (Phase 1, dev) | Re-run codegen for the new paths |
| `@radix-ui/*` (Dialog, etc.) | ✔ present (Phase 1) | Compose `SecretRevealDialog`, filters |
| `@tanstack/react-query-devtools` | ⚠ optional, dev | Add if not already present — inspect cache/invalidation |
| `Intl` (RelativeTimeFormat, NumberFormat, DateTimeFormat) | stdlib (browser) | Format latency/time — **no** date-fns dependency |
| `crypto.randomUUID` | stdlib (browser) | Suggest an `idempotency_key` — no uuid package |

> Phase 3 typically **adds no new runtime dependency** — it wires TanStack Query + Zod (already present) and leans on `Intl`/`crypto` from the platform. A JSON code-editor library is deliberately avoided (a textarea + `JSON.parse` suffices); a richer editor is a Phase 5 concern.

---

## Out of scope (don't add these now)

- WebSocket live feed / the animated "wire" delivery board → **Phase 4**.
- Delivery **replay** UI (`POST /deliveries/{id}/replay` exists in the contract) → **Phase 4** (replay requires JWT-scoped auth).
- Analytics charts (`/analytics/overview`, `/analytics/endpoints/{id}`) → **Phase 4**.
- Alert rules / alert notifications UI (`/alert-rules`, `/alert-notifications`) → **Phase 4**.
- Secret **rotation** UI → deferred with the backend (`endpoint_secret_versions`, erd §12) — the single secret suffices for the MVP.
- Showing `event_type`/`payload` on a delivery row → blocked by the contract (no message read endpoint); revisit when the backend exposes one.
- Bulk endpoint actions / CSV export of deliveries → **Phase 6**.
- Member/RBAC gating on endpoint mutations → **Phase 6**.
- A total/cursor-based deliveries count → pairs with the live feed in **Phase 4**.

---

## Recommended implementation order

1. **Codegen + schemas** — re-run `openapi-typescript`; write the Zod schemas for endpoints, deliveries, events.
2. **API methods + mappers** — `lib/api/{endpoints,deliveries,events}.ts` + `lib/domain` VMs and `deriveDeliveryState`; unit-test the mappers first.
3. **Query-key factories + read queries** — `endpointKeys`/`deliveryKeys`, `useEndpoints`/`useEndpoint`/`useEndpointsMap`.
4. **Endpoint UI + create** — `EndpointList`, `EndpointForm`, `EventTypeSubscriptionEditor`, `SsrfHint`, `useCreateEndpoint` + `SecretRevealDialog`.
5. **Update/delete** — optimistic `useUpdateEndpoint`/`useDeleteEndpoint` with rollback.
6. **Send test event** — `SendTestEventPanel` + `useSendTestEvent` (202 vs 200).
7. **Deliveries list** — `useDeliveries` infinite query + `DeliveryFilters` bound to `searchParams` + `DeliveryRow`.
8. **Delivery detail** — `useDelivery` + `useDeliveryAttempts`, `AttemptTimeline`, `DeliveryStateDiagram`.
9. **Routes + ⌘K** — wire the `(dashboard)` pages, metadata, error/loading boundaries, command actions.
10. **E2E + axe** — the Playwright flows and accessibility sweeps last, once the surfaces exist.

---

## What we learn

- Server-state management with TanStack Query: query-key factories, precise invalidation, optimistic mutations with snapshot rollback, and offset-based `useInfiniteQuery`.
- Zod as the runtime edge (the Pydantic analog) — validating every response before it enters the cache, turning contract drift into a caught error.
- Anti-corruption `DTO → view-model` mappers, including deriving UI states (the `retrying` pill) the API does not model.
- Handling a one-time secret safely in a client: never caching, never persisting, bounding its lifetime to a modal.
- URL-as-state for shareable, reloadable filtered views — and treating `searchParams` as untrusted input.
- Safe rendering of untrusted remote strings (`response_body`) and defense-in-depth against XSS.
- Mirroring a backend aggregate+log split in read models (delivery detail vs the append-only attempt timeline).
- Consuming an OpenAPI contract honestly — building only what the wire actually exposes, and deferring the rest.

---

## Implementation notes — where the code diverged

Every item below is a place the shipped code does something other than what this document specified. In each case the reason is recorded here, in the style Phase 1 and Phase 2 established, so the plan and the tree agree.

| # | The plan said | The code does | Why |
|---|---|---|---|
| 1 | `deriveDeliveryState` maps `dead_letter` → a red pill labelled "dead-letter", `failed` → a red pill labelled "Failed" — five UI pills over a four-value `DeliveryState` | `DeliveryState` **gained a fifth member**, `dead_letter`; `StatusPill` maps it to the same red token as `failed` and to a distinct label | The two states differ only by their word, which is exactly what `StatusPill`'s label map is for. Adding the member keeps one union and one exhaustive `Record`, so a component cannot forget the case; `STATE_VAR` and the wire board's chip map gained the fifth key with a note that the demo never produces one. This *changed* Phase 1 behaviour — `dead_letter` used to map to `failed` — and the tests that asserted the old mapping were updated rather than kept |
| 2 | `retrying` is `pending` + `attempt_count ≥ 1` + `next_retry_at` in the future | The same, and `deriveDeliveryState(dto, now = Date.now())` takes the clock as a parameter | The Phase 1 rule was `attempt_count > 0 \|\| next_retry_at !== null`, which called a row with a *lapsed* retry time "retrying" — the plan's stricter rule is the one that means "in backoff". Injecting the clock is what makes the boundary testable and lets a list judge every row against one instant. The `backingOff` fixture's `next_retry_at` had to become future-relative, because a fixed date makes a fixture that means `retrying` on the day it was written and `pending` forever after |
| 3 | The event-type rule is `^[a-z0-9_]+(\.[a-z0-9_]+)+$` | `^[^\s.]+\.[^\s.]+$` — exactly two non-empty segments, case preserved | The plan's regex disagrees with the shipped `EventType` value object in *both* directions: it accepts `invoice.payment.failed` (three segments, which `__post_init__` rejects) and refuses `Order.Created` (which it accepts). A client looser than the server turns a fast answer into a 422; a stricter one refuses subscriptions that would have worked. Subscription matching is an exact string comparison, so the editor also stopped lower-casing input — silently rewriting `Order.Created` would register a subscription that never fires |
| 4 | `lib/api/{endpoints,deliveries,events}.ts` return view-models (`EndpointVM[]`, `DeliveryVM`) | They return Zod-parsed **DTOs**; the mapping to view-models happens in the feature hooks | `eslint.config.mjs` forbids `lib-api → lib-domain`, and the mapper lives in `lib/domain`. Returning DTOs is what lets the resource methods exist at all; the anti-corruption boundary is unchanged, it simply sits one layer up — which is where `use-me.ts` already had it |
| 5 | Zod schemas live in `lib/api/schemas/`; `lib/domain/schemas.ts` keeps the Phase 1 delivery schemas | `lib/domain/schemas.ts` was **deleted**; all response and request schemas are in `lib/api/schemas/{endpoints,deliveries,events,parse}.ts` | Two homes for the same kind of thing, and only one of them reachable from the layer that now parses. The old placement's argument ("a delivery DTO is parsed on its way to a view-model") stopped holding the moment the adapter validated its own responses |
| 6 | View-models are `EndpointVM` / `DeliveryVM` / `AttemptVM` in `lib/domain/{endpoint,delivery}.ts` | The existing `Endpoint` / `Delivery` / `DeliveryAttempt` in `lib/domain/types.ts`, extended | Phase 1's divergence #5 set the precedent: renaming working files to match a document is the wrong direction of travel. The names are already the view-models, and six files import them |
| 7 | Routes live under `app/(dashboard)/` | `app/(app)/` | Phase 2 named the route group `(app)`; this document was written before it existed |
| 8 | The screens are `features/*/components/*` | The composing screens are `app/(app)/<route>/*-screen.tsx`; the presentational pieces stay in the feature slices | The deliveries board needs `useEndpointsMap` from the endpoints slice, and the dependency rule allows a cross-slice reach only from the routing layer. `shell-root.tsx` is the Phase 2 precedent for exactly this shape |
| 9 | Query-key factories live at `features/*/keys.ts` and are a feature's own | They live there, and `eslint.config.mjs` gained a **`feature-keys`** element that any feature may import | `useSendTestEvent` is an endpoints-slice mutation that has to invalidate the deliveries list. The alternative was spelling that key by hand, which is the drift the factories exist to prevent. Narrow on purpose (`features/*/keys.ts` only), and modelled on the existing `feature-toast` carve-out |
| 10 | — | `components/ui/{select,textarea}.tsx`, `components/ui/{use-now,time-ago}.tsx` and `lib/utils/format.ts` are new | The plan says "add no new primitive unless a gap appears". Four appeared: a status filter and an endpoint picker need a `Select`, the JSON payload editor needs a `Textarea`, and every relative timestamp needs a clock that is not read during render (`react-hooks/purity` is explicit about why) |
| 11 | The delivery view-model is derived on read, so `retrying` stops being true when the backoff lapses | It is derived at **fetch** time, inside the `queryFn` | Deriving it on read means calling `Date.now()` during a render, which produces a value that changes with nothing to explain it. The honest consequence — `retrying` carries the same staleness as the `attempt_count` beside it — is stated in the hook, and the wire feed in Phase 4 is what replaces it |
| 12 | `EndpointList` takes `onEdit` / `onDelete` | It takes an `actions(endpoint)` render prop | The row's controls are a link *and* a button, which two callbacks cannot express without the list deciding what each one renders — and the list is meant to own nothing but pixels |
| 13 | SSRF is advisory: the form shows guidance, the server's 422 is the enforcement | The same, **plus** a non-blocking `Field.warning` when the typed hostname is literally loopback or in a private range | `Field`'s own docstring anticipated exactly this ("a loopback URL is suspicious, not invalid, and marking it `aria-invalid` would tell a screen reader the form cannot be submitted when it can"). It is pure string inspection — no DNS, no fetch — the value stays submittable, and the server keeps the last word |

### The mock backend grew a write side

`mocks/fixtures/endpoints.ts` and `deliveries.ts` were frozen arrays; they are stores now, with `mocks/fixtures/events.ts` holding the idempotency map. That is what makes an optimistic mutation testable at all — a rollback and a reconciliation look identical when the server's answer never changes — and it is why `tests/setup.ts` resets three more stores between tests. The SSRF refusal is modelled too, deliberately more crudely than the backend's (which resolves the host and inspects the address): what it buys is that the console's 422-onto-the-`url`-field mapping is exercised rather than assumed.

### Two things worth knowing before Phase 4

- **The deliveries board has no total.** `hasNextPage` is "the last page came back full", so a final page holding exactly `limit` rows costs one extra empty fetch. `useDeliveries` computes the next offset from rows already held rather than from `pages.length * limit`, which is the only version that survives a short page mid-list.
- **`response_body` is the console's one untrusted-string surface.** It is rendered as a plain string child of a `<pre>` — React escapes it — and capped again at 4096 characters on top of the backend's truncation. `attempt-timeline.test.tsx` asserts that an `<img onerror=…>` body creates no element, which is the assertion to keep if that component is ever rewritten.
