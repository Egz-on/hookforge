# Phase 4 — Live Dashboard & Analytics (Weeks 13-17)

> **Goal:** Realize "the wire" in-app — a real-time delivery feed over WebSockets, analytics (success rate, latency, volume), manual and bulk replay, and alert-rule management.

---

## What we're building

The observability surface of the dashboard. Phase 3 made deliveries visible as a paginated list; Phase 4 makes them *move*. A single per-workspace WebSocket streams every delivery outcome into the Signal Room live board, the analytics view turns the backend's scalar rollups and the deliveries list into legible charts, and two write flows land on top — replay (single + bulk) and alert-rule CRUD with a notifications log.

By the end of this phase the dashboard must:

1. hold **one** authenticated WebSocket per workspace (auth-before-connect, `4401`-aware) that streams `pending / success / failed / dead_letter` outcomes and survives drops via exponential backoff + jitter,
2. render the **live delivery board** ("the wire") — nodes *your app → Hookforge → endpoints* pulsing by state — plus overview stat tiles (success rate, in-retry, dead-letter),
3. show **analytics charts** — success rate, p50/p95 latency, and volume over time — with time-range controls, semantic status colors, and `tabular-nums`,
4. **replay** a single failed delivery and **bulk-replay** a selection, honoring the backend's JWT-only replay constraint (API-key sessions get `403`),
5. manage **alert rules** (per-endpoint failure thresholds) and browse the **notifications log**,
6. never trust the live tail as truth — on every (re)connect it **reconciles** against the REST history.

---

## Before you start — current state

This is greenfield frontend work that builds only on what the earlier **frontend** phases delivered (P1 Foundation & Design System, P2 Auth & App Shell, P3 Endpoints & Deliveries — see `overview.md` roadmap). The backend contract for everything below already exists in [`openapi.json`](../../openapi.json) (analytics, alert-rules, alert-notifications, deliveries + replay) plus the non-OpenAPI `GET /ws/deliveries` WebSocket route. No backend work is in scope.

| State | Status | What remains for Phase 4 |
|---|---|---|
| Realtime transport (`lib/realtime`) | ✗ Not started | A native-`WebSocket` client: token-before-connect, `4401` handling, backoff+jitter, liveness watchdog, Zod-validated frames |
| Live board ("the wire") in-app | ✗ Not started | `WireBoard` + `useWireBoard` view-model folding the stream into node/edge pulses and a bounded live feed |
| Analytics feature (`features/analytics`) | ✗ Not started | Overview/endpoint queries + client-side time-series derivation + chart primitives + time-range controls |
| Replay UI | ✗ Not started | `useReplayDelivery` + `useBulkReplay`, `ReplayButton`/`ReplayConfirmDialog`, JWT/API-key gating |
| Alerts feature (`features/alerts`) | ✗ Not started | Alert-rule CRUD hooks + form/list, notifications log (paginated) |
| Chart primitives in `components/ui` | ✗ Not started | Token-driven, a11y-first SVG chart parts (axis, legend, tooltip, empty/skeleton) |

### Frontend that already exists (from Phase 3 — don't recreate it)

Several assets Phase 4 depends on were delivered by earlier frontend phases and are **referenced, not rebuilt**:

| Asset | Where | What remains for Phase 4 |
|---|---|---|
| Typed API client (`openapi-typescript`) + fetcher + JWT auth/refresh | `lib/api/**` (delivered in Phase 2 — reference) | **Regenerate** for analytics/alerts/replay types (already in `openapi.json`); reuse the fetcher + in-memory access token |
| TanStack Query provider + query-key conventions | `app/**` provider, `features/*/hooks` (delivered in Phase 2 — reference) | Add new query keys; reuse invalidation patterns |
| Workspace context + protected `(dashboard)` layout + ⌘K | `features/auth`, `app/(dashboard)` (delivered in Phase 2 — reference) | Mount the realtime provider in the dashboard layout; add ⌘K actions (Replay, jump to Analytics/Alerts) |
| Deliveries list + attempt timeline | `features/deliveries` (delivered in Phase 3 — reference) | **Extend** with a Replay action + bulk-select bar; reuse `DeliveriesTable`/`AttemptTimeline` |
| `lib/domain` `DeliveryStatus` type + mapper, Zod edge schemas | `lib/domain`, `lib/api/schemas` (delivered in Phase 3 — reference) | Extend the status mapper for the transient `failed` wire state; add analytics/alert schemas |
| Design-system primitives + tokens | `components/ui` (Button, Panel, StatusPill, Table, Tabs, Dialog, Toast, EmptyState, Skeleton), `app/globals.css` tokens (delivered in Phase 1 — reference) | Reuse; add chart + board components on top |
| Vitest/TL + MSW + Playwright + axe harness | `tests/**`, `vitest.config` (delivered in Phase 1 — reference) | Add a **mock WebSocket** + analytics/alerts MSW handlers |

---

## Architecture decisions

The reasoning is the phase's real learning — most of it comes from matching the frontend to the backend's transport and contract shape (`overview.md`, the backend `docs/faza4.md`, and `openapi.json`).

| # | Decision | Choice | Reasoning |
|---|---|---|---|
| 1 | Where realtime lives | A **`DeliveryStreamClient` in `lib/realtime` (C)**, exposed to features only via `useDeliveryStream` (B) | The dependency rule: only the adapter speaks WS; components never open a socket, hooks conduct it. Mirrors the backend's `DeliveryEventPublisher` port hiding the transport |
| 2 | Sockets per workspace | **Exactly one** WS, mounted in the `(dashboard)` layout, shared via context | A socket per component/page multiplies server subscriptions and Redis fan-out; one connection + selector reads is both correct and cheap (§ *In-depth* G) |
| 3 | WS authentication | Short-lived **access token before `accept()`**, offered via `Sec-WebSocket-Protocol` subprotocol (query-param fallback) | Browsers can't set `Authorization` on the WS handshake; the backend validates before accept and closes `4401` on failure. Subprotocol avoids URL/log leakage (§ *In-depth* A) |
| 4 | Reconnection | Exponential backoff + **full jitter**, cap 30s, application-level liveness watchdog | Jitter prevents a thundering herd when the API restarts; the watchdog catches half-open sockets the browser won't surface (§ *In-depth* B) |
| 5 | The stream is a tail, not truth | Treat pub/sub as **at-most-once**; **reconcile via REST** on every (re)connect | Redis pub/sub drops events for disconnected clients; the DB is the source of truth. On reconnect we invalidate `deliveries`/`analyticsOverview` so gaps fill from REST (§ *In-depth* C, backend faza4 § E) |
| 6 | Frame validation | Every WS frame is parsed with a **Zod** schema at the edge; malformed → dropped, never thrown | Socket data is as untrusted as HTTP; Zod is the WS analog of Pydantic. A bad frame must not crash the board |
| 7 | The `failed` state | Live board renders transient **`failed`**; durable views use only `pending / success / dead_letter` | `failed` exists **only** on the wire — it never persists. `pending` + a future `next_retry_at` is the "retrying" visual. This split drives the whole status mapper (§ *In-depth* D) |
| 8 | Time-series source | **Derived client-side** from `GET /deliveries` over `since/until`; headline p50/p95 tiles use the server's `/analytics/overview` values | The contract exposes **no** time-series endpoint — only scalar overview + per-endpoint scalar. Client percentiles over a page are approximate, so server-computed p50/p95 stays authoritative for the tiles (§ *In-depth* E) |
| 9 | Replay auth gating | Detect API-key sessions and **disable/pre-empt** replay; surface the `403` as "JWT required" | Replay writes a `replay_job` with `actor_user_id`, which API keys don't have → backend returns `403`. Gate in the UI rather than let the click fail (backend faza4 line 119) |
| 10 | Bulk replay | **Client-side fan-out** with a concurrency cap + progress + partial-failure report | There is no bulk-replay endpoint; each replay **clones** a message (no dedupe), so a confirm step + disable-in-flight prevents accidental double-delivery (§ *In-depth* F) |
| 11 | Charting layer | **Hand-rolled SVG + `d3-scale`/`d3-shape`**, wrapped as `components/ui` primitives | Full control over tokens, semantic status encoding, `tabular-nums`, legends, and a `<table>` fallback for AA — a chart framework fights all of these (`overview.md` dataviz discipline) |
| 12 | Render pressure | rAF-batched event coalescing + a **bounded ring buffer** feed + virtualized rows | A busy workspace emits hundreds of events/sec; unbatched `setState` per frame would thrash React (§ *In-depth* H) |

---

## Expanded checklist

All delivered. Items owned by earlier phases are marked "(delivered in Phase N-1 — reference)".

> **As built (close-out).** The code is the source of truth where it diverged from this plan:
> 1. **WS auth is `?token=` query-param only** — the backend (`src/presentation/api/v1/routers/ws.py`) validates the query token before `accept()` and supports no `Sec-WebSocket-Protocol` offer; decision #3's subprotocol preference was not implementable against the real contract. The token is the short-lived access token, never the refresh token.
> 2. **The stream carries outcomes only** (`success | failed | dead_letter`) — `pending` never travels; frames are `{delivery_id, endpoint_id, status, latency_ms, error}`.
> 3. **`toWireState` already existed** as `deriveDeliveryState` in `lib/domain/mappers.ts` (Phase 3); the live event type is `LiveDeliveryEvent`, distinct from the demo board's `DeliveryEvent`.
> 4. **Routes live under `app/(app)/`** (the codebase's group), not `(dashboard)`; files are kebab-case; unit tests are colocated, not under `tests/unit/`; axe runs via `axe-core` + the existing `tests/a11y.ts` harness, not jest-axe.
> 5. **The API-key replay gating UI is structurally unreachable** — browser sessions are always JWTs (BFF cookie flow), so there is no API-key session to disable the button for. The `403 → "needs a signed-in user"` mapping ships in `use-replay-delivery` and is unit-tested via handler override; the e2e spec documents why it cannot be driven from the UI.
> 6. **The feed is bounded (100 rows) instead of virtualized** — a constant-size DOM needs no virtualizer.
> 7. **Wire geometry moved to `lib/wire/topology.ts`** (from `features/deliveries/components/`) so the realtime slice and the marketing demo share it without a cross-slice import; `layoutWire` generalized to N endpoints.
> 8. **`/analytics` takes no server params** — the overview is window-less by contract, so `useAnalyticsOverview()` has no range; the range drives only the client-derived series (capped at 5×200 rows, flagged `sampled`; only completed outcomes carry a timestamp the client can bucket by).
> 9. **One hard-won correctness rule**: the app-layer realtime gate must never change the tree's *shape* when identity settles — the always-mounted provider takes `workspaceId: string | null`. The structural version remounted the whole shell mid-interaction whenever `/me` resolved late (caught by an e2e probe, pinned by a regression test).
> 10. **One deliberate breach of "no backend work in scope"**: `ws.py` gained a 20s `{"type":"heartbeat"}` frame. Without it, the client's 45s frame-silence watchdog cannot tell a *quiet* workspace from a half-open socket, and every idle dashboard would tear down and redial a healthy connection — plus run the full reconcile — every ~46 seconds, forever. The client needed no change: any frame rearms the watchdog before the Zod edge drops what it does not recognise. (The docker services were down in this session, so `tests/integration/test_ws_route.py` should be re-run once they are up; all 373 backend unit tests pass.)

### A. UI / Components

- [x] `WireBoard` — the signature live board: three node columns (*source → Hookforge → endpoints*) with animated edges; props `{ nodes, edges, pulses, reducedMotion }`, no data
- [x] `WireNode` / `WireEdge` / `PulseDot` — atomic parts that pulse by semantic status; motion via `transform`/`opacity` only, gated on `prefers-reduced-motion`
- [x] `LiveFeed` / `LiveFeedRow` — a streaming row that flashes on arrival then settles to a `StatusPill`
- [x] `ConnectionIndicator` — `live / reconnecting / offline` pill bound to the WS state
- [x] `StatTile` + `StatTileRow` — metric tile (label, `tabular-nums` value, delta, status accent); reused for success rate / in-retry / dead-letter
- [x] Chart primitives: `TimeSeriesChart`, `LatencyBandChart` (p50/p95 band), `VolumeBars` (stacked by status), `ChartAxis`, `ChartLegend` (accessible list), `ChartTooltip`, `ChartEmpty`, `ChartSkeleton`, `DataTableFallback`
- [x] `TimeRangePicker` — segmented control (1h / 24h / 7d / custom), emits a range, no fetching
- [x] `AlertRuleForm` — controlled fields (channel, destination, endpoint, `failure_threshold`, `window_minutes`); validation display only
- [x] `AlertRuleList` / `AlertRuleRow` / `ThresholdBadge`, `NotificationList` / `NotificationRow`
- [x] `ReplayButton`, `ReplayConfirmDialog` (Radix `AlertDialog`), `BulkReplayBar` (selection + progress)
- [x] Reuse `Button`, `Panel`, `StatusPill`, `Table`, `Tabs`, `Dialog`, `Toast`, `EmptyState`, `Skeleton` (delivered in Phase 1 — reference); `DeliveriesTable`, `AttemptTimeline` (delivered in Phase 3 — reference)

### B. Features / State

- [x] `useDeliveryStream(workspaceId)` — wraps `DeliveryStreamClient`; returns `{ status, lastEventAt, subscribe }`; on connect/reconnect invalidates `deliveries` + `analyticsOverview` (reconciliation)
- [x] `useWireBoard()` — view-model: folds the stream into node/edge pulse state + a bounded recent-rows buffer; coalesces bursts with `requestAnimationFrame`
- [x] `useConnectionStatus()` — selector over the stream for `ConnectionIndicator`
- [x] `useAnalyticsOverview(range)` — query on `GET /analytics/overview`; `refetchInterval` + invalidated by stream activity
- [x] `useEndpointAnalytics(endpointId)` — query on `GET /analytics/endpoints/{id}`
- [x] `useDeliverySeries(range)` — derives time buckets (volume / latency / success-rate) from paginated `GET /deliveries` within `since/until`; memoized bucketing
- [x] `useTimeRange()` — URL-synced (`searchParams`) range state
- [x] `useReplayDelivery()` — mutation on `POST /deliveries/{id}/replay`; optimistic "replaying" flag; maps `403 → JWT-required`, `409 → not-replayable`, `404`
- [x] `useBulkReplay()` — sequences single replays with a concurrency cap; per-item outcome + progress
- [x] `useAlertRules()` / `useCreateAlertRule()` / `useUpdateAlertRule()` / `useDeleteAlertRule()` — CRUD queries/mutations with cache updates + toast
- [x] `useAlertNotifications()` — paginated/infinite query on `GET /alert-notifications` (`limit`/`offset`)
- [x] Reuse `useDeliveries`, `useDelivery`, `useDeliveryAttempts` (delivered in Phase 3 — reference); reuse `useAuth`/`useWorkspace` + `getAccessToken` (delivered in Phase 2 — reference)

### C. Data / API

- [x] `lib/realtime/DeliveryStreamClient` — native `WebSocket`: `connect(getToken)`, subprotocol/query-param token, backoff+jitter, liveness watchdog, `on(event)`, `close()`; per-frame `DeliveryStatusEventSchema` (Zod), never throws
- [x] `lib/realtime/backoff.ts` — pure `nextDelay(attempt)` (base 1s, factor 2, cap 30s, full jitter) — unit-testable in isolation
- [x] Regenerate the typed client for analytics/alerts/replay (delivered generator in Phase 2 — reference)
- [x] Zod edge schemas: `AnalyticsOverviewSchema`, `EndpointAnalyticsSchema`, `AlertRuleSchema`, `AlertRuleCreateSchema`, `AlertRuleUpdateSchema`, `AlertNotificationSchema`, `ReplayResponseSchema`, `DeliveryStatusEventSchema`
- [x] `lib/domain` types: `DeliveryEvent`, `WireState` (`pending | retrying | success | failed | dead_letter`), `AnalyticsOverview`, `EndpointAnalytics`, `AlertRule`, `AlertNotification`, `TimeBucket`
- [x] Mappers (anti-corruption, no SDK types above): `toAnalyticsOverview`, `toEndpointAnalytics`, `toAlertRule`, `toAlertNotification`, `toReplayResult`, `toWireState(status, nextRetryAt)`
- [x] `getWsUrl()` + `getAccessToken()` bridge to the Phase-2 auth layer (in-memory access token; refresh on `4401`)

### D. Routing / App

- [x] `app/(dashboard)/dashboard/page.tsx` — the live dashboard (WireBoard + stat tiles + LiveFeed); workspace-guarded
- [x] `app/(dashboard)/analytics/page.tsx` — charts + `TimeRangePicker`; range in `searchParams`
- [x] `app/(dashboard)/analytics/endpoints/[endpointId]/page.tsx` — per-endpoint analytics
- [x] `app/(dashboard)/alerts/page.tsx` — alert-rule CRUD + notifications log (Tabs)
- [x] `features/realtime/RealtimeProvider` mounted in `app/(dashboard)/layout.tsx` — one socket, shared via context
- [x] Extend the deliveries route (delivered in Phase 3 — reference) with the Replay action + bulk-select bar
- [x] Register ⌘K actions: "Replay delivery", "Go to Analytics", "Go to Alerts" (delivered ⌘K in Phase 2 — reference)

### E. Tests

- [x] Unit (Vitest + TL, fakes/MSW): status mapper, `backoff` schedule, `DeliveryStreamClient` (fake timers + mock socket), `useDeliverySeries` bucketing, replay error mapping, bulk-replay concurrency, form validation, `WireBoard` render + reduced-motion, jest-axe on charts/board/forms
- [x] E2E (Playwright + axe): live board pulse + tile increment via a mock WS, reconnect→reconcile, `4401`→refresh→reconnect, time-range change, single + bulk replay (incl. API-key `403`), alert-rule CRUD + notifications pagination

---

## Detailed flows

### Live board — one socket, folded into the wire

```
(dashboard)/layout.tsx
   └── RealtimeProvider  (mounts ONE DeliveryStreamClient per workspace)
             │  getToken() → short-lived access token (P2 auth)
             ▼
   DeliveryStreamClient.connect()
             │  wss://<api>/ws/deliveries   subprotocol: [hookforge.v1, bearer.<token>]
             ▼
   ── stream of DeliveryStatusEvent (Zod-validated) ──▶ context
             │
   ┌─────────┴───────────────────────────────┐
   ▼                                          ▼
 useWireBoard()                          useConnectionStatus()
   │ rAF-coalesce + ring buffer               │
   ▼                                          ▼
 WireBoard (nodes pulse by state)        ConnectionIndicator (live/reconnecting/offline)
 LiveFeed  (rows flash → settle)
 StatTileRow (success rate / in-retry / dead-letter)
```

### WebSocket connect handshake (auth before accept)

```mermaid
sequenceDiagram
    participant C as DeliveryStreamClient (browser)
    participant A as FastAPI /ws/deliveries
    participant R as Redis pub/sub
    C->>A: WS upgrade, Sec-WebSocket-Protocol: hookforge.v1, bearer.<token>
    A->>A: validate token BEFORE accept()
    alt token invalid / missing
        A-->>C: close 4401
        C->>C: refresh access token (once) → reconnect, else → route to login
    else token valid
        A-->>C: accept() (echo subprotocol hookforge.v1)
        A->>R: SUBSCRIBE ws:deliveries:{workspace_id}
        C->>C: invalidate deliveries + analyticsOverview (reconcile)
        R-->>A: {event}
        A-->>C: {event}  (raw JSON → Zod → view-model)
        C-->>A: (socket close on unmount) → A UNSUBSCRIBEs
    end
```

### Connection lifecycle (backoff + liveness)

```mermaid
stateDiagram-v2
    [*] --> Connecting: mount / online
    Connecting --> Live: accept() + first frame
    Connecting --> Backoff: error / close (not 4401)
    Live --> Backoff: close / liveness watchdog timeout
    Backoff --> Connecting: delay = min(30s, base*2^n) ± full jitter
    Connecting --> Refreshing: close 4401
    Live --> Refreshing: close 4401
    Refreshing --> Connecting: token refreshed
    Refreshing --> Unauthorized: refresh failed
    Unauthorized --> [*]: route to login
    Live --> Offline: navigator offline
    Offline --> Connecting: online event
```

### Replay — single (`POST /deliveries/{id}/replay`)

```
Replay clicked (on a dead_letter delivery)
        │  session is API-key?  ── yes ──▶ button disabled + tooltip "JWT required"
        │  no
        ▼
  ReplayConfirmDialog (Radix AlertDialog)  ── confirm ──▶ useReplayDelivery.mutate(id)
        │  POST /deliveries/{id}/replay   (Authorization: Bearer <access token>)
        ▼
  ├── 202 { new_delivery_id, replay_job_id } → toast + invalidate deliveries → new row appears
  ├── 403 → "Replay needs a signed-in user (JWT), not an API key"
  ├── 409 → "This delivery isn't replayable (only dead-letter)"
  └── 404 → "Delivery not found"
```

---

## WebSocket client — reconnect, backoff & liveness

The client owns three timers and one rule: **the DB is truth, the socket is a tail.**

| Concern | Mechanism | Value |
|---|---|---|
| Backoff | `min(cap, base * 2^attempt)` then **full jitter** `random(0, delay)` | base 1s, cap 30s |
| Reset | On a connection that stays `Live` past a stability window | 10s uptime → `attempt = 0` |
| Liveness | Watchdog reset on every inbound frame; on timeout → close + reconnect | 45s silence |
| Server keepalive | Protocol-level WS ping frames from Starlette are answered by the browser automatically | (transport) |
| `4401` | **One** silent access-token refresh → reconnect; a second `4401` → stop, route to login | — |
| Offline | Pause reconnection on `navigator.offline`; resume on `online` | — |
| Reconcile | Every `open` invalidates `deliveries` + `analyticsOverview` | — |

> **Why an application-level watchdog, not a client ping:** the API is a pure subscribe-and-forward — it will not echo an app-level `ping`. A half-open TCP socket can sit silent without firing `onclose`. Resetting a 45s watchdog on every real frame detects that silence and forces a clean reconnect. Protocol-level keepalive (server ping → browser pong) handles NAT/idle timeouts underneath.

---

## Analytics — scalar tiles vs derived time-series

The contract gives **scalars**, not series. The frontend composes both cleanly and is honest about which number is authoritative.

| Chart / tile | Source | Authoritative? |
|---|---|---|
| Success-rate tile, p50/p95 tiles, total events, failed-24h | `GET /analytics/overview` (server `percentile_cont`) | **Yes** — headline numbers |
| Endpoints active / disabled | `GET /analytics/overview` | Yes |
| Per-endpoint success rate, p50/p95, last failure, failure reasons | `GET /analytics/endpoints/{id}` | Yes |
| Volume-over-time (stacked by status) | `useDeliverySeries` — bucket `GET /deliveries` counts over `since/until` | Trend only |
| Latency-over-time (p50/p95 band) | `useDeliverySeries` — bucket `last_latency_ms` per window | **Approximate** (page-bounded) |
| Success-rate-over-time | `useDeliverySeries` — `success / (success + dead_letter)` per bucket | Trend only |
| In-retry tile | bounded `GET /deliveries?status=pending` (future `next_retry_at`) + live increments | Reconciled |

> **Note:** `GET /deliveries` caps at `limit=200` and returns no total-count header, so the derived series is a **windowed sample**, not a full aggregate. Charts show the sampled window with a "widen range / load more" affordance; the tiles above them carry the server-computed truth. A dedicated `delivery_stats_daily` HTTP surface is the clean fix and is deferred (see *Out of scope*).

---

## Live status — mapping delivery state to the wire

One visual vocabulary spans a durable status set and a transient wire event. `toWireState(status, nextRetryAt)` is the single source of this mapping.

| Wire state | Comes from | Token | Shape cue (not color-only) |
|---|---|---|---|
| `success` | durable `success` / live `success` | success `#3FB950` | filled check dot |
| `pending` | durable `pending`, no/near `next_retry_at` | pending `#58A6FF` | hollow dot |
| `retrying` | durable `pending` with a **future** `next_retry_at` | retrying `#E3B341` | dot + spinner tick |
| `failed` | **live only** (a failed attempt, not persisted) | failed `#F85149` | short pulse, decays |
| `dead_letter` | durable `dead_letter` / live `dead_letter` | dead-letter `#F85149` | filled ✕ dot |

> **Why `failed` is live-only:** the backend never persists `failed` — a failed attempt is either rescheduled (`pending` + `next_retry_at`) or terminal (`dead_letter`). The board's transient amber-red `failed` pulse is a *moment*, and `GET /deliveries?status=…` filters only `pending / success / dead_letter`. Encoding this in one mapper keeps the tiles, filters, and board consistent (backend faza4 § F).

---

## UI / Components layer

Presentational only — no fetching, no rules. New this phase (reused primitives referenced from earlier phases).

| Component | Kind | Props (no data) | Notes |
|---|---|---|---|
| `WireBoard` | signature | `nodes`, `edges`, `pulses`, `reducedMotion` | The live board; pure render of a view-model |
| `WireNode` / `WireEdge` / `PulseDot` | atom | `state: WireState`, `intensity` | Motion via `transform`/`opacity`, reduced-motion → static |
| `LiveFeed` / `LiveFeedRow` | list | `rows`, `onSelect` | Virtualized; row flashes then settles |
| `ConnectionIndicator` | atom | `status: 'live'\|'reconnecting'\|'offline'` | Also an `aria-live` status region |
| `StatTile` / `StatTileRow` | atom | `label`, `value`, `delta?`, `status?` | `tabular-nums`; status accent, not decoration |
| `TimeSeriesChart` / `VolumeBars` / `LatencyBandChart` | chart | `buckets`, `range`, `reducedMotion` | SVG + `d3-scale`; semantic status fills |
| `ChartLegend` / `ChartAxis` / `ChartTooltip` | chart part | series/tick descriptors | Legend is a focusable `<ul>`; axis values `tabular-nums` |
| `ChartEmpty` / `ChartSkeleton` / `DataTableFallback` | chart part | `range` / `rows` | AA fallback: a `<table>` of the same data |
| `TimeRangePicker` | control | `value`, `onChange` | Segmented; keyboard arrow-navigable |
| `AlertRuleForm` | form | `defaultValue`, `endpoints`, `errors`, `onSubmit` | Controlled; no I/O |
| `AlertRuleList` / `AlertRuleRow` / `ThresholdBadge` | list | `rules`, callbacks | — |
| `NotificationList` / `NotificationRow` | list | `notifications`, `onLoadMore` | Status pill per row |
| `ReplayButton` / `ReplayConfirmDialog` / `BulkReplayBar` | action | `disabled`, `reason?`, `progress?` | Radix `AlertDialog`; disabled-in-flight |

---

## Features / State layer

Hooks conduct; components render. Query keys extend the Phase-2 convention.

| Hook / Query | Kind | Returns | Notes |
|---|---|---|---|
| `useDeliveryStream(workspaceId)` | context hook | `{ status, lastEventAt, subscribe }` | Owns the client; reconciles on (re)connect |
| `useWireBoard()` | view-model | `{ nodes, edges, pulses, rows }` | rAF-coalesced; bounded ring buffer (≈100) |
| `useConnectionStatus()` | selector | `'live'\|'reconnecting'\|'offline'` | Drives `ConnectionIndicator` |
| `useAnalyticsOverview(range)` | query | `AnalyticsOverview` | `['analytics','overview',range]`; refetch + stream-invalidated |
| `useEndpointAnalytics(id)` | query | `EndpointAnalytics` | `['analytics','endpoint',id]` |
| `useDeliverySeries(range)` | derived query | `TimeBucket[]` | Buckets paginated `GET /deliveries`; memoized |
| `useTimeRange()` | state | `[range, setRange]` | URL-synced via `searchParams` |
| `useReplayDelivery()` | mutation | `mutate(id)` | Optimistic flag; `403/409/404` mapped |
| `useBulkReplay()` | mutation | `run(ids)`, `progress` | Concurrency-capped fan-out; per-item outcome |
| `useAlertRules()` | query | `AlertRule[]` | `['alert-rules']` |
| `useCreateAlertRule` / `useUpdateAlertRule` / `useDeleteAlertRule` | mutation | — | Cache update + toast; `422` surfaced on the form |
| `useAlertNotifications()` | infinite query | `AlertNotification[]` | `limit`/`offset` pagination |

---

## Data / API layer

The only layer that speaks HTTP/WS. Zod validates at the edge; mappers strip SDK types so nothing generated leaks upward.

| Method / Transport | Endpoint | Zod schema | Mapper → view-model |
|---|---|---|---|
| `getAnalyticsOverview()` | `GET /analytics/overview` | `AnalyticsOverviewSchema` | `toAnalyticsOverview` |
| `getEndpointAnalytics(id)` | `GET /analytics/endpoints/{id}` | `EndpointAnalyticsSchema` | `toEndpointAnalytics` |
| `listAlertRules()` / `getAlertRule(id)` | `GET /alert-rules[/{id}]` | `AlertRuleSchema` | `toAlertRule` |
| `createAlertRule(body)` | `POST /alert-rules` | `AlertRuleCreateSchema` (out), `AlertRuleSchema` (in) | `toAlertRule` |
| `updateAlertRule(id, body)` | `PATCH /alert-rules/{id}` | `AlertRuleUpdateSchema` | `toAlertRule` |
| `deleteAlertRule(id)` | `DELETE /alert-rules/{id}` | — | — |
| `listAlertNotifications(limit,offset)` | `GET /alert-notifications` | `AlertNotificationSchema` | `toAlertNotification` |
| `replayDelivery(id)` | `POST /deliveries/{id}/replay` | `ReplayResponseSchema` | `toReplayResult` |
| `listDeliveries(filter)` | `GET /deliveries` (delivered in Phase 3 — reference) | `DeliverySchema` | `toDelivery` (+ `toWireState`) |
| **WS** `DeliveryStreamClient` | `wss://<api>/ws/deliveries?…` | `DeliveryStatusEventSchema` | `toDeliveryEvent` |

**Contract notes (from `openapi.json`).** `AlertRuleCreate` = `{ channel: string(1..32), destination: string, failure_threshold: int, window_minutes: int, endpoint_id?: uuid|null }` — **`channel` is a free string, not an enum**; the UI offers a curated `<select>` but sends a string and must not assume a fixed set. `AlertRuleUpdate` bounds: `failure_threshold 1..100000`, `window_minutes 1..10080`, `destination 1..320`. `AnalyticsOverviewResponse` p50/p95 are **nullable** (no data yet → render "—"). `ReplayResponse` = `{ new_delivery_id, replay_job_id }`. `DeliveryStatusFilter` = `pending | success | dead_letter` only.

---

## Routing / App layer

| Route | Type | Guard | Composition |
|---|---|---|---|
| `app/(dashboard)/layout.tsx` | layout | workspace (delivered in Phase 2 — reference) | Mounts `RealtimeProvider` (one socket) |
| `app/(dashboard)/dashboard/page.tsx` | page | workspace | `WireBoard` + `StatTileRow` + `LiveFeed` + `ConnectionIndicator` |
| `app/(dashboard)/analytics/page.tsx` | page | workspace | `TimeRangePicker` + charts; range in `searchParams` |
| `app/(dashboard)/analytics/endpoints/[endpointId]/page.tsx` | page | workspace | `useEndpointAnalytics` |
| `app/(dashboard)/alerts/page.tsx` | page | workspace | Tabs: `AlertRuleForm`/`AlertRuleList` + `NotificationList` |
| `app/(dashboard)/deliveries/**` | page | workspace (delivered in Phase 3 — reference) | Extended with `ReplayButton` + `BulkReplayBar` |

> **Why the provider sits in the layout, not each page:** the dashboard, analytics, and deliveries pages all read the same stream. Mounting one `RealtimeProvider` in the shared `(dashboard)` layout means one socket regardless of navigation within the group; page components consume it through context selectors (§ *In-depth* G).

---

## Accessibility & security — notes

- **Live-region etiquette:** the feed is `aria-live="polite"` and **throttled** — announce summarized state changes (e.g. "3 deliveries failed"), never every frame, or a busy workspace floods a screen reader. Offer a "pause live updates" control.
- **Motion:** all pulses are `transform`/`opacity` only and gated on `prefers-reduced-motion`; with motion off the board is fully legible via static `StatusPill`s and a subtle opacity settle. One visible focus ring, 44px targets, WCAG AA.
- **Charts:** color is never the sole encoder — status carries a redundant shape/label; the legend is a real focusable list; axis + tooltip values use `tabular-nums`; every chart has a `DataTableFallback` behind a toggle for AA and keyboard users.
- **WS token:** short-lived **access** token only, preferred via `Sec-WebSocket-Protocol` (query strings leak into proxy/access logs and history); never put the **refresh** token on the URL; never log the token; `wss://` only.
- **`4401` discipline:** one silent refresh + reconnect; a repeated `4401` stops the loop and routes to login — never hammer the handshake.
- **Replay (mutating, JWT-only):** gate the button for API-key sessions (pre-empt the `403`); require a confirm dialog; disable while in-flight (each replay clones a message — a double-click = two deliveries); bulk replay confirms the count and reports per-item results.
- **CSP:** `connect-src` must include the API `wss://` origin; charts render inline (no CDN); response bodies and notification/destination strings are escaped — no `dangerouslySetInnerHTML`.
- **Reconcile, don't trust the tail:** never derive an authoritative "all healthy" state from the live stream — a missed `dead_letter` during a disconnect would hide a failure. Counts always come from REST; the stream only *nudges* a refetch.

---

## In-depth clarifications — design decisions

### A) WebSocket auth without headers

A browser `WebSocket` can't set an `Authorization` header on the handshake, so the credential rides the connection itself. We offer two subprotocols — `['hookforge.v1', 'bearer.<accessToken>']` — the server validates the `bearer.*` entry **before** `accept()` and echoes `hookforge.v1`. The query-param form (`?token=…`) is the fallback for environments that mangle subprotocols, but it leaks into logs, so it must carry a short-lived **access** token, never a refresh token. Isolation is structural: the server derives `workspace_id` from the validated token and only ever subscribes to that workspace's channel — the client can't request another workspace's stream (backend faza4 § D).

### B) Reconnect: exponential backoff + full jitter + liveness

Naive fixed-interval reconnection synchronizes every client into a thundering herd the instant the API restarts. Full jitter (`random(0, min(cap, base*2^n))`) spreads reconnections across the window. Backoff resets only after the socket has been `Live` past a stability window, so a flapping connection doesn't reset to 1s and hammer. The liveness watchdog exists because a half-open TCP socket can stay silent without firing `onclose`; resetting a 45s timer on every real frame turns that silence into a clean reconnect. `4401` is special-cased out of backoff: it's an auth problem, not a network one, so we refresh the token once and reconnect rather than spin.

### C) The stream is at-most-once — reconcile via REST

Redis pub/sub is fire-and-forget: a client disconnected when an event is published simply misses it. That's acceptable because the DB is the source of truth and `GET /deliveries` / `/analytics/*` reconstruct any dropped state. So on **every** `open` the client invalidates the `deliveries` and `analyticsOverview` queries — the tail resumes live, and the gap during the disconnect fills from REST. The board is a live *view*, never the ledger (backend faza4 § E).

### D) `failed` lives only on the wire

The durable status set is `pending / success / dead_letter`; `failed` is never persisted (a failed attempt is either rescheduled or terminal). The live board renders a transient `failed` pulse that decays, but the deliveries filter and the tiles only ever see the durable three. The subtlety that trips people up: a durable `pending` with a **future** `next_retry_at` is semantically "retrying" — a distinct amber visual from a fresh `pending`. Centralizing all of this in `toWireState(status, nextRetryAt)` keeps the board, the filter chips, and the tiles from drifting.

### E) Time-series is derived client-side

The contract has no time-series endpoint — only scalar overview and per-endpoint scalar. So `useDeliverySeries` buckets `GET /deliveries` over the selected `since/until`. Two honest limits follow: (1) `limit=200` with no total-count header makes the series a **windowed sample**; (2) percentiles computed over that page are **approximate**. We resolve both by keeping the headline p50/p95 and success-rate **tiles** on the server-computed `/analytics/overview` values (authoritative) and treating the *trend lines* as illustrative, with a "widen range" affordance. The clean fix — a `delivery_stats_daily` HTTP surface — is a backend addition and is deferred.

### F) Bulk replay without a bulk endpoint

There's no bulk-replay route, so `useBulkReplay` fans out single `POST …/replay` calls with a small concurrency cap (e.g. 4) and a progress bar, collecting per-item outcomes so one `409` doesn't sink the batch. Because each replay **clones** a message (no idempotency dedupe), replaying the same delivery twice creates two new deliveries — hence a confirm step showing the count and disable-in-flight on every `ReplayButton`. Capping concurrency also avoids stampeding the API from the client.

### G) One socket per workspace

Opening a socket per page or per component multiplies server-side subscriptions and Redis fan-out for zero benefit — every consumer wants the same workspace stream. `RealtimeProvider` in the `(dashboard)` layout holds exactly one `DeliveryStreamClient`; `useWireBoard`, `useConnectionStatus`, and the tiles read it through context selectors, so many components share one connection and re-render only on the slice they select.

### H) Render pressure from a busy stream

A high-volume workspace can emit hundreds of events per second. Committing React state per event would thrash the reconciler. The stream hook coalesces events into a `requestAnimationFrame` batch, folds them into a **bounded ring buffer** (the feed keeps ≈100 rows), and the board animates a capped number of concurrent pulses. The `LiveFeed` is virtualized so DOM size stays constant regardless of throughput.

---

## Folder structure (Phase 4 additions)

```
app/
  (dashboard)/
    layout.tsx                      (+ mount RealtimeProvider)          ★
    dashboard/page.tsx              live board + tiles + feed           ★
    analytics/page.tsx              charts + time range                 ★
    analytics/endpoints/[endpointId]/page.tsx                          ★
    alerts/page.tsx                 rules + notifications               ★
components/ui/
    charts/                         TimeSeriesChart, VolumeBars,
                                    LatencyBandChart, ChartLegend,
                                    ChartAxis, ChartTooltip,
                                    ChartEmpty, DataTableFallback       ★
    StatTile.tsx, StatTileRow.tsx, PulseDot.tsx,
    ConnectionIndicator.tsx, TimeRangePicker.tsx                        ★
features/
    realtime/
      RealtimeProvider.tsx          context, one socket                 ★
      hooks/useDeliveryStream.ts, useWireBoard.ts,
            useConnectionStatus.ts                                      ★
      components/WireBoard.tsx, WireNode.tsx, WireEdge.tsx,
                 LiveFeed.tsx                                           ★
    analytics/
      hooks/useAnalyticsOverview.ts, useEndpointAnalytics.ts,
            useDeliverySeries.ts, useTimeRange.ts                       ★
      lib/bucketize.ts              deliveries → TimeBucket[]           ★
    alerts/
      hooks/useAlertRules.ts, useAlertNotifications.ts                  ★
      components/AlertRuleForm.tsx, AlertRuleList.tsx,
                 NotificationList.tsx                                   ★
    deliveries/                     (delivered in Phase 3 — reference)
      hooks/useReplayDelivery.ts, useBulkReplay.ts                      ★
      components/ReplayButton.tsx, ReplayConfirmDialog.tsx,
                 BulkReplayBar.tsx                                      ★
lib/
  realtime/
    DeliveryStreamClient.ts, backoff.ts, wsUrl.ts                      ★
  api/schemas/                      analytics, alerts, replay, wsEvent  ★
  domain/                           DeliveryEvent, WireState, toWireState,
                                    AnalyticsOverview, AlertRule …      ★
tests/
  unit/realtime/, unit/analytics/, unit/alerts/                        ★
  e2e/live-board.spec.ts, e2e/replay.spec.ts, e2e/alerts.spec.ts       ★
  mocks/mockWebSocket.ts, msw/analytics.ts, msw/alerts.ts              ★
```

---

## Testing plan

### Unit (Vitest + Testing Library, fakes/MSW)

- **`toWireState`:** durable `pending` + future `next_retry_at` → `retrying`; durable `pending` else → `pending`; live `failed` → `failed`; `success`/`dead_letter` pass through; unknown status → dropped.
- **`backoff.nextDelay`:** monotonic-then-capped at 30s; jitter stays within `[0, delay]` (seeded RNG); resets after the stability window.
- **`DeliveryStreamClient`** (fake timers + mock socket): schedules a reconnect on non-`4401` close; watchdog fires a reconnect after 45s silence; `4401` triggers one refresh→reconnect, a second `4401` stops and emits `unauthorized`; a malformed frame is dropped (Zod), not thrown; `close()` unsubscribes and cancels timers.
- **`useDeliverySeries`/`bucketize`:** N deliveries across a range → correct per-bucket counts + a monotonic time axis; empty window → `ChartEmpty`; a page at `limit=200` is flagged as a sample.
- **`useReplayDelivery`:** `403` → "JWT required" + button gated; `409` → not-replayable; `202` invalidates `deliveries`; double-click blocked while in-flight.
- **`useBulkReplay`:** concurrency cap respected (≤4 in flight); a mid-batch `409` doesn't abort the rest; per-item outcomes reported.
- **`AlertRuleForm`:** `failure_threshold ≥ 1`, `window_minutes 1..10080`, `destination` required; a server `422` maps to field errors; `channel` sent as a free string.
- **`WireBoard`:** pulses render the correct semantic status class; `prefers-reduced-motion` removes animation classes; tiles use `tabular-nums`.
- **a11y (jest-axe):** no violations on charts, board, and forms; legend is a list; `aria-live` region present and polite.

### E2E / Integration (Playwright, axe)

- **Live board:** a mock WS server emits `success` then `dead_letter` → the board pulses and the dead-letter tile increments; assert the row appears in the feed.
- **Reconnect → reconcile:** force-drop the socket after a `dead_letter` was emitted while "offline"; on reconnect the client refetches `deliveries` and the missed row appears **from REST** (proves reconciliation, not the tail).
- **`4401` refresh:** an expired WS token closes `4401` → the client silently refreshes and reconnects with no user action; a hard-expired session (refresh fails) routes to login.
- **Analytics:** change `TimeRangePicker` 24h → 7d → charts + tiles refetch and the URL reflects the range; axe passes on the page; p50/p95 render "—" when the overview returns null.
- **Replay:** from a `dead_letter` delivery → Replay → confirm → `202` → toast + new delivery row; an **API-key session** shows Replay disabled with the "JWT required" reason (and a direct call returns `403`).
- **Bulk replay:** select 3 dead-letter deliveries → confirm → progress completes with a per-item result; one `409` is reported without failing the batch.
- **Alerts:** create a rule (threshold/window) → it appears in the list; toggle `is_active` via PATCH; delete; the notifications log paginates via `limit`/`offset`.
- **Keyboard path:** ⌘K → "Go to Analytics" → Tab to a chart's data-table fallback; ⌘K → "Replay delivery" opens the confirm dialog with focus trapped.

---

## Dependencies

| Package | Status | Action |
|---|---|---|
| `@tanstack/react-query` | ✔ present (Phase 2) | Reuse; add analytics/alerts/replay query keys |
| `zod` | ✔ present (Phase 1/2 edge) | Add analytics/alert/replay/WS-event schemas |
| `openapi-typescript` | ✔ present (Phase 2) | **Regenerate** the client (analytics/alerts/replay already in `openapi.json`) |
| `d3-scale`, `d3-shape` | ✗ new | **Add** — scales/paths for the hand-rolled SVG charts (tree-shakeable; full token/a11y control) |
| native `WebSocket` | ✔ platform | No dependency — the client is hand-written in `lib/realtime` |
| Radix `@radix-ui/react-alert-dialog` | ⚠ add if absent | Replay confirm; reuse the Phase-1 Dialog wrapper if it already covers `AlertDialog` |
| `msw` | ✔ present (Phase 1 harness) | Add analytics/alerts/replay handlers |
| `@axe-core/playwright`, `jest-axe` | ✔ present (Phase 1) | Reuse on the new pages/components |
| `@playwright/test` | ✔ present (Phase 1) | Add a mock WS server for live-board specs |

> Phase 4 adds essentially **one** runtime dependency pair (`d3-scale`/`d3-shape`) and possibly the Radix `AlertDialog` primitive; the realtime transport is native and everything else is already wired.

---

## Out of scope (don't add these now)

- Server-computed time-series / a `delivery_stats_daily` HTTP endpoint (the FE derives series client-side for now) → **backend addition / Phase 6**.
- A true **bulk-replay** endpoint (the FE fans out single replays) → **backend**.
- Per-channel destination validators / Slack/PagerDuty channel polish (the contract's `channel` is a free string) → **Phase 5/6**.
- Notification **read/ack** state and filtering → **Phase 6**.
- **Multi-workspace** live switching / cross-workspace board → **Phase 6 (multi-tenant + RBAC)**.
- The public **marketing** live board (reuses `WireBoard` in the hero) → **Phase 5**.
- Client RUM / WebSocket health metrics dashboards → **Phase 6 (observability)**.
- Alerting **from the attempt timeline** and inline threshold sparklines → later.

---

## Recommended implementation order

1. **C — types + schemas + mappers.** Regenerate the client; write the Zod schemas and `lib/domain` types; land `toWireState` first (everything visual depends on it).
2. **C — `DeliveryStreamClient` + `backoff`.** Token/subprotocol, backoff+jitter, liveness, `4401` refresh, Zod frame validation. Unit-test with fake timers + a mock socket **before** any UI.
3. **B — `useDeliveryStream` + `RealtimeProvider`.** One socket in the dashboard layout; reconnect→reconcile wiring; `ConnectionIndicator`.
4. **A+B — tiles + the wire.** `StatTile`/`StatTileRow`, then `WireBoard`/`LiveFeed` fed by `useWireBoard`.
5. **B+C — analytics.** `useAnalyticsOverview`/`useEndpointAnalytics`, then `useDeliverySeries`/`bucketize`.
6. **A — chart primitives + `TimeRangePicker`**, then wire the analytics pages (D) with URL-synced range.
7. **Replay.** `useReplayDelivery` + `ReplayButton`/`ReplayConfirmDialog` (JWT gating), then `useBulkReplay` + `BulkReplayBar`.
8. **Alerts.** CRUD hooks + `AlertRuleForm`/`AlertRuleList` + `NotificationList`; the alerts page.
9. **E — tests throughout;** Playwright + axe (mock WS server) at the end.

---

## What we learn

- Realtime UI over native WebSockets — auth-before-connect, resilient reconnect (exponential backoff + full jitter), and application-level liveness detection.
- Treating a fire-and-forget stream as a **tail** and reconciling against REST truth — never letting the live view become the ledger.
- Validating untrusted socket frames at the edge with **Zod** — the Pydantic analog for WebSocket data.
- Deriving time-series client-side from a paginated REST list, and knowing when a server-computed scalar is the authoritative number and a client trend is merely illustrative.
- Accessible, token-driven **data visualization** — semantic status encoding, redundant (non-color) cues, `tabular-nums`, live-region etiquette, and a table fallback.
- **Optimistic, guarded mutations** with contract-driven auth constraints (replay is JWT-only → `403` for API keys) and safe fan-out for a missing bulk endpoint.
- View-model **state machines** — collapsing durable and transient delivery states into one visual vocabulary (`toWireState`) so board, filters, and tiles never disagree.
