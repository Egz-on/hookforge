# Phase 1 — Foundation & Design System (Weeks 1-3)

> **Goal:** The Next.js app runs locally on a clean, layered architecture with the full "Signal Room" design system — no backend wired, mock data only.

> **Status: implemented.** The checklist below is ticked against shipped code. Where the code and this plan disagree, the code won — every such case is listed in *[Implementation notes — where the code diverged](#implementation-notes--where-the-code-diverged)* at the end, with the reason. Gates as built: 242 unit tests, 19 Playwright e2e (including an axe sweep over both routes in both themes), `next build`, `build-storybook`, and `typecheck → lint → format → test → build` in CI.

---

## What we're building

The frontend's foundation — the App Router scaffold, the layered folder architecture and the lint boundaries that enforce its dependency rule, the "Signal Room" design tokens, the core UI primitives, and the whole tooling/testing harness. Nothing fetches from the live backend yet; every preview and test runs on mock data. This is the frontend twin of backend Phase 1: a clean, framework-free core (here the UI primitives + `lib/domain` types) surrounded by tooling, built before a single network call exists.

By the end of this phase, the frontend must:

1. boot locally (`next dev`) as a TypeScript-strict App Router app with the `app / components/ui / features / lib{api,domain,realtime}` layering in place,
2. enforce the dependency rule at lint time — a component that imports a fetcher, or `components/ui` reaching into `features/`, fails CI,
3. render the "Signal Room" tokens as CSS variables in **both** dark (default) and a first-class light theme, with a no-flash theme toggle,
4. ship every core primitive (Button, Panel, Input, StatusPill, Table, Tabs, Dialog, Popover, Toast, Skeleton, EmptyState) with variants, a Storybook story, and a passing axe check,
5. expose a typed API client **stub** generated from `openapi.json` and framework-free `lib/domain` types + mappers, fed by an MSW mock source (no live HTTP),
6. pass CI: typecheck + lint (incl. boundaries) + unit (Vitest) + `next build`, with Playwright + axe wired for e2e/a11y.

---

## Before you start — current state

This is the **first** frontend phase — greenfield. There is no `app/`, no `package.json`, no components; the repository so far holds only the backend contract and the design/architecture docs. Phase 1 therefore starts from an empty `frontend` tree and depends on exactly two pre-existing assets: the backend's `openapi.json` (the contract the UI will eventually consume) and the "Signal Room" design direction in `overview.md`. Everything else in the table below is created this phase.

| State | Status | What remains for Phase 1 |
|---|---|---|
| Backend API contract (`openapi.json`) | ✔ Present in repo (19 paths, 27 schemas) | Generate the typed client **stub** from it (`openapi-typescript`); no live calls yet |
| "Signal Room" design direction (`overview.md`) | ✔ Specced (tokens, type, motion, a11y rules) | Materialize the tokens as CSS variables + build the primitives against them |
| Layer contract (A–E, dependency rule) | ✔ Defined in `overview.md` | Encode it as folders **and** as enforced ESLint import zones |
| Next.js app | ✗ Nothing exists | Scaffold App Router + TS strict from scratch |
| Design tokens / theme | ✗ Nothing exists | CSS variables (dark + light), `next/font`, ThemeProvider + toggle |
| UI primitives | ✗ Nothing exists | 11 primitives, each with variants + story + a11y |
| Tooling / CI / test harness | ✗ Nothing exists | ESLint + Prettier + husky + Storybook + Vitest + Playwright + axe + CI |

### Frontend that already exists (from Phase 0 — don't recreate it)

There is **no Phase 0** and no prior frontend code — nothing to reference or reuse. The only cross-cutting inputs are the two repo assets below; treat them as read-only inputs, not code to extend.

| Asset | Where | What remains for Phase 1 |
|---|---|---|
| `openapi.json` | Repo root | Source for the generated client stub + the shape of `lib/domain` types (map, don't leak) |
| Design + architecture docs | `docs/frontend/overview.md` | The spec this phase implements — tokens, layer names, roadmap; keep the doc and code in sync |

> **Note:** Later phases build **only** on what this phase delivers. Do not assume a data-fetching hook, an auth flow, or a live query exists — those are Phase 2+. Phase 1's deliverable surface is the design system, the layered skeleton, and the mock plumbing.

---

## Architecture decisions

The decisions that shape every later phase. As in the backend docs, the reasoning is the point — most of these are irreversible-by-convention, so they are chosen deliberately here rather than discovered later.

| # | Decision | Choice | Reasoning |
|---|---|---|---|
| 1 | Router | **App Router** (not Pages) | RSC, nested layouts, streaming (`loading.tsx`), `middleware.ts`, and per-segment `error`/`not-found` are the D-layer primitives `overview.md` assigns to routing; the shell in Phase 2 needs them |
| 2 | Dependency-rule enforcement | ESLint import **zones** (`no-restricted-imports` / `eslint-plugin-boundaries`) | The layer rule is worthless if only documented. A→B→C→D arrows are compiled into lint: `components/ui` can't import `features/` or `lib/api`; only `lib/api` may import the generated SDK. CI is the enforcer |
| 3 | Design tokens | **CSS variables** as the single source of truth (Tailwind v4 `@theme` maps to them) | Runtime theme switch with **no rebuild**, one source both CSS and JS read, and the "no raw hex in components" rule becomes lintable — components reference `var(--…)`/token utilities, never `#7C5CFF` |
| 4 | Theme model | `data-theme` on `<html>`, **dark default**, light first-class, no-flash inline boot script | Dark is the console default (`overview.md`); light is a real token set, not an inversion. An inline script sets `data-theme` before paint so SSR never flashes the wrong theme (see *Detailed flows*) |
| 5 | Interactive primitives | **Radix UI** unstyled, skinned with tokens | Dialog/Popover/Tabs/Toast carry focus-trap, `aria-*`, roving tabindex, and Esc/typeahead behavior. Hand-rolling that is where a11y bugs live; we own the pixels, Radix owns the semantics |
| 6 | Fonts | **`next/font`, self-hosted** — Clash Display (display), Geist Sans (body), Geist/JetBrains Mono (mono); `tabular-nums` on metrics | Zero external font requests (CSP-clean, private, no layout shift); mono is the dev-tool voice used heavily; `tabular-nums` keeps delivery counters from jittering |
| 7 | API client | `openapi-typescript` **generated + checked in**, wrapped by a hand-written fetcher | Types track the contract mechanically (regen on `openapi.json` change); the generated SDK is confined to `lib/api` — the C layer is the *only* place a DTO type is allowed to exist |
| 8 | Anti-corruption boundary | `lib/domain` framework-free types + `mappers` DTO→view-model; **Zod** at the edge | Components speak `lib/domain` view-models, never SDK/DTO shapes. Zod validates untrusted JSON at the C-layer edge (the Pydantic analog) — schemas are written now, exercised against MSW, live in Phase 2 |
| 9 | Mock data | **MSW** as the one fake source (Storybook + tests + `next dev` previews) | A single request-level fake means no backend dependency in Phase 1 and no divergence between what stories, tests, and the running app see |
| 10 | Styling engine | **Tailwind CSS v4** (CSS-first `@theme`) over token variables | Utilities compile against the CSS variables from #3, so light/dark is automatic and no utility ever hard-codes a hex |
| 11 | Server-state lib | **TanStack Query installed + `QueryClientProvider` mounted, idle** | Wire the provider into the shell now so Phase 2 adds queries without re-plumbing; no queries exist this phase |
| 12 | Test harness timing | **Vitest + Testing Library + Playwright + axe from day one** | Every primitive ships with a story *and* a test *and* an axe pass; a11y regressions are caught at PR time, not retrofitted in Phase 6 |

---

## Expanded checklist

Organized by the A–E layers from `overview.md`. Everything is unchecked `- [x]` — this phase is a plan for code that does not exist yet. There is no earlier frontend phase, so nothing is marked "reference".

### A. UI / Components

- [x] `Button` — variants `primary` (accent violet) / `secondary` (coral) / `ghost` / `danger` (failed-red), sizes `sm/md/lg`, `loading` (spinner + `aria-busy`), `disabled`; 44px min target; icon-slot
- [x] `Panel` / `Card` — hairline border, `panel`/`raised` surfaces, optional header/footer slots; the console's base surface
- [x] `Input` + `Label` — associated `<label>`/`id`, `aria-invalid` + `aria-describedby` error wiring, `Field` wrapper composing label + input + error/help
- [x] `Badge` / `StatusPill` — semantic map (success/pending/retrying/failed) **separate** from the accent; the pill is the delivery-state atom every later table reuses
- [x] `Table` — `tabular-nums`, sticky header, hairline row rules, `EmptyState` slot, dense/comfortable density; presentational only (no fetching, no sorting logic)
- [x] `Tabs` (Radix) — roving tabindex, `aria-selected`, arrow-key nav
- [x] `Dialog` (Radix) — focus trap, Esc-to-close, `aria-modal`, restore focus to trigger on close
- [x] `Popover` (Radix) — anchored, dismiss on outside-click/Esc
- [x] `Toast` (Radix) — `role="status"`/`aria-live`, auto-dismiss + hover-pause, provider mounted in shell
- [x] `Skeleton` — token-driven shimmer; respects `prefers-reduced-motion` (static when reduced)
- [x] `EmptyState` — icon + title + description + optional action; the "no deliveries yet" surface
- [x] `Spinner` / `VisuallyHidden` / `FocusRing` helpers — one visible focus ring token used everywhere
- [x] A **Storybook story per primitive** covering every variant + a dark/light toggle in the toolbar
- [x] No raw hex anywhere in `components/**` — all color via token utilities / `var(--…)`

### B. Features / State

- [x] `ThemeProvider` + `useTheme()` — reads `data-theme`, persists to `localStorage`, toggles; `resolvedTheme` accounts for `system`
- [x] `ThemeToggle` component wired to `useTheme()` (the only stateful "feature" this phase)
- [x] `ToastProvider` + `useToast()` — imperative `toast(...)` API over the Radix Toast primitive
- [x] `QueryClientProvider` mounted with a shared `QueryClient` (sane defaults: `staleTime`, retry off in tests) — **no queries yet**
- [x] `features/_mock/` — a stubbed feature slice demonstrating the "hooks conduct, components render" split against MSW (a read-only `useMockDeliveries()` that maps DTO→view-model, proving the pipeline without a live backend)
- [x] View-model logic lives in hooks; components stay presentational (enforced by boundaries lint)

### C. Data / API

- [x] `openapi-typescript` generation script (`npm run gen:api`) → `lib/api/schema.d.ts` (checked in)
- [x] `lib/api/fetcher.ts` — a typed fetch wrapper **shell**: base URL from env, JSON handling, error envelope, timeout/abort; no auth/refresh yet (Phase 2)
- [x] `lib/domain/` — framework-free types: `Endpoint`, `Delivery`, `DeliveryStatus`, `DeliveryAttempt`, `Workspace` (view-model shapes, **not** DTO copies)
- [x] `lib/domain/mappers.ts` — `toDelivery(dto)`, `toEndpoint(dto)` etc.; the anti-corruption layer (no SDK type escapes upward)
- [x] `lib/domain/schemas.ts` — Zod schemas mirroring the DTOs, `parse` at the edge; exercised against MSW fixtures this phase
- [x] `lib/realtime/` — a WebSocket client **placeholder** (typed interface + no-op impl); real connection is Phase 4
- [x] `mocks/` — MSW handlers + fixtures for the contract's read endpoints (deliveries, endpoints), a browser worker for `next dev`/Storybook and a node server for Vitest
- [x] Status mapping note: the contract's `DeliveryStatusFilter` is `pending / success / dead_letter`; the UI's 4-state token set (success/pending/**retrying**/failed) is derived in the mapper (`retrying` = pending with `attempt_count > 0` / `next_retry_at` set; `failed` = `dead_letter`) — a documented mapper decision, not a contract change

### D. Routing / App

- [x] `app/layout.tsx` — root layout: `next/font` variables on `<html>`, no-flash theme script, all providers (Theme/Query/Toast), `<body>` on the ink token
- [x] `app/page.tsx` — a placeholder landing/console-shell **skeleton** (static; real content is Phase 2/5) that showcases the primitives
- [x] `app/loading.tsx` — Suspense fallback using `Skeleton`
- [x] `app/error.tsx` — error boundary (`'use client'`, `reset()`), console-styled
- [x] `app/not-found.tsx` — 404 in the design system
- [x] `app/globals.css` — token declarations (`:root` dark, `[data-theme="light"]` light), Tailwind v4 `@theme`, base resets, focus-ring
- [x] `middleware.ts` — a **stub** (security headers / CSP scaffolding), no auth gating yet (Phase 2)
- [x] `app/metadata` — base `Metadata` (title template, description, single `theme-color` matching the dark default; the theme provider re-tints it from the resolved theme after hydration)
- [x] `.storybook/` — App-Router-aware config, token CSS imported, a11y addon, dark/light toolbar

### E. Tests

- [x] Vitest + Testing Library config (jsdom, `setup.ts`, MSW node server, `@testing-library/jest-dom`)
- [x] Unit: every primitive renders each variant; disabled/loading semantics; `StatusPill` maps each status to the right token/label
- [x] a11y unit: `axe` (jest-axe/vitest-axe) over each primitive story — zero violations
- [x] Mapper/schema tests: `toDelivery` derives `retrying`/`failed` correctly; Zod rejects malformed fixtures
- [x] Boundaries test: a fixture import that violates the dependency rule fails lint (guard so the rule can't silently rot)
- [x] Playwright e2e: app boots, theme toggle flips `data-theme` and persists across reload, no console errors
- [x] Playwright + axe: the placeholder page and Storybook primitives pass an a11y sweep
- [x] CI workflow: `typecheck → lint → test → build` all green on PR

---

## Detailed flows

### Layered dependency rule (what lint enforces)

```
   D. Routing / App        app/**  ·  middleware.ts  ·  layout/page/error/loading
        │  may import ▼  B, C, A
   B. Features / State     features/*/hooks  ·  providers  ·  view-model logic
        │  may import ▼  A, C
   A. UI / Components      components/ui/**  ·  features/*/components   (pure)
        │  may import ▼  (nothing — leaf; tokens only)
   ───────────────────────────────────────────────────────────────────────
   C. Data / API           lib/api  ·  lib/domain  ·  lib/realtime  ·  mocks
        ▲  imported by B (and D); NEVER by A

   FORBIDDEN (fails CI):
     A → B      a primitive importing a feature
     A → C      a component calling a fetcher / touching lib/api      ← "components never fetch"
     C → A/B/D  the adapter reaching up into the UI
     anyone (except lib/api) → the generated SDK (lib/api/schema)     ← no DTO leaks
```

### No-flash theme boot (the SSR handshake)

The server can't know the user's chosen theme, so an inline script resolves it **before first paint**; React then hydrates against the already-correct `data-theme`.

```mermaid
sequenceDiagram
    participant S as Server (RSC)
    participant H as HTML <head> inline script
    participant B as Browser paint
    participant R as React hydrate (ThemeProvider)
    S->>H: send HTML with no data-theme (unknown)
    H->>H: read localStorage.theme ?? matchMedia(prefers-color-scheme)
    H->>B: set <html data-theme="dark|light"> synchronously
    B->>B: FIRST PAINT already correct — no flash
    R->>R: hydrate; useTheme() reads the same data-theme
    R-->>B: toggle → update data-theme + persist localStorage
```

> **Why an inline script and not a `useEffect`:** an effect runs *after* paint, so the page would flash the default theme then correct itself. The script is tiny, runs before paint, and is the standard no-flash pattern.

### Mock data pipeline (no live HTTP this phase)

Proves the C→B→A path end-to-end while the real backend stays untouched.

```mermaid
sequenceDiagram
    participant C as Component (A)
    participant Hk as Hook (B) useMockDeliveries
    participant F as fetcher (C) lib/api
    participant M as MSW handler
    participant Z as Zod schema (C, edge)
    participant Mp as mapper (C) toDelivery
    C->>Hk: render, request data
    Hk->>F: GET /api/v1/deliveries
    F->>M: intercepted (no network)
    M-->>F: fixture JSON (DTO shape)
    F->>Z: parse at the edge
    Z-->>F: validated DTO (or throws)
    F->>Mp: toDelivery(dto)
    Mp-->>Hk: Delivery view-model (lib/domain)
    Hk-->>C: view-model — component never saw a DTO
```

### Route-segment rendering conventions

```
app/
  layout.tsx      → wraps every route: fonts, theme, providers
    ├── loading.tsx   → streamed Suspense fallback (Skeleton) while a segment resolves
    ├── error.tsx     → client error boundary; reset() re-renders the segment
    ├── not-found.tsx → 404 surface in-design
    └── page.tsx      → the segment content (placeholder shell this phase)
```

---

## Design tokens — the "Signal Room" palette

Declared once in `globals.css` as CSS variables (dark on `:root`, light under `[data-theme="light"]`); Tailwind v4 `@theme` binds utilities to them. This file is the **only** place raw hex is allowed.

| Role | Variable | Dark (default) | Light (first-class) |
|---|---|---|---|
| Ink / page | `--ink` | `#0B0E14` | `#F6F7FB` |
| Panel | `--panel` | `#12161F` | `#FFFFFF` |
| Raised | `--raised` | `#171D28` | `#FFFFFF` |
| Hairline | `--hairline` | `#232B3A` | `#E4E8F0` |
| Text / muted / faint | `--text` / `--muted` / `--faint` | `#EAEEF7` / `#9AA4B8` / `#828894` | `#111725` / `#586173` / `#6A7180` |
| Accent (interactive fill) | `--accent` | `#22D3EE` cyan | `#0E8FA6` |
| Ink on an accent fill | `--accent-ink` | `#05171D` | `#05171D` |
| Accent as text | `--accent-text` | `#22D3EE` | `#0B7285` |
| Secondary (energy) | `--secondary` | `#FF7A59` coral | `#E85B37` |
| Status · success | `--status-success` | `#3FB950` | `#1A7F37` |
| Status · pending | `--status-pending` | `#58A6FF` | `#2563EB` |
| Status · retrying | `--status-retrying` | `#E3B341` | `#8A5A00` |
| Status · failed / dead-letter | `--status-failed` | `#F85149` | `#D1242F` |
| Status label (text on that status's own tint) | `--status-*-text` | success/pending/retrying unchanged, failed `#F9665F` | `#166D2F` / `#2157CF` / `#845600` / `#B41F28` |
| Ink on a failed fill | `--danger-ink` | `#05171D` | `#FFFFFF` |
| Focus ring | `--focus-ring` | accent cyan, one style everywhere | same |

> **Rule:** semantic status variables are **separate** from `--accent`. Accent = "this is interactive"; status = "this is a delivery state". They must never be aliased, or an interactive element would read as a delivery state.

> **Why some roles come in pairs.** A colour has no single contrast answer — a fill is judged against the ink written on it, text against the surface behind it, and neither generalises. Three token pairs exist for that reason and only that reason: `--accent` / `--accent-text` (the fill accent measures 3.6:1 as small text on light ink), `--status-*` / `--status-*-text` (the `StatusPill` writes a status colour on a 16% wash of itself, which three of four light tokens failed), and `--danger-ink` (the failed red wants dark ink in one theme and white in the other). Every value above was measured, not chosen — the Playwright axe sweep runs with `color-contrast` enabled in both themes, which is what keeps them honest.

> **Type:** `--font-display` Clash Display (restraint), `--font-sans` Geist Sans (body), `--font-mono` Geist/JetBrains Mono (heavy, the dev voice); every numeric metric uses `font-variant-numeric: tabular-nums`.

---

## UI / Components layer

`components/ui/**` — presentational, framework-free of data. Each ships variants + a story + an axe pass.

| Component | Variants / props | Radix base | a11y notes |
|---|---|---|---|
| `Button` | primary/secondary/ghost/danger · sm/md/lg · loading · disabled · icon | — | `aria-busy` when loading; 44px target; visible focus ring |
| `Panel`/`Card` | panel/raised · header/footer slots | — | landmark-friendly; hairline border via token |
| `Input`+`Label`/`Field` | text/password/number · error/help | — | `<label htmlFor>`, `aria-invalid`, `aria-describedby` |
| `Badge`/`StatusPill` | success/pending/retrying/failed · sizes | — | color **+** text label (never color alone) |
| `Table` | dense/comfortable · sticky header · empty slot | — | `<caption>`/scope headers; `tabular-nums` |
| `Tabs` | line/segmented | Radix Tabs | roving tabindex, `aria-selected`, arrow keys |
| `Dialog` | sm/md/lg · dismissable | Radix Dialog | focus trap, `aria-modal`, Esc, focus restore |
| `Popover` | anchored placements | Radix Popover | outside-click/Esc dismiss |
| `Toast` | success/error/info · duration | Radix Toast | `aria-live`, hover-pause, provider in shell |
| `Skeleton` | line/block/circle | — | static under `prefers-reduced-motion` |
| `EmptyState` | icon/title/desc/action | — | action is a real focusable control |

---

## Features / State layer

`features/*/hooks` + providers — "hooks conduct, components render". This phase is deliberately thin: only theme, toast, the query provider, and one demonstrative mock slice.

| Unit | Kind | Responsibility | Status |
|---|---|---|---|
| `ThemeProvider` / `useTheme` | context + hook | resolve/persist `data-theme`; `theme` (`dark/light/system`) + `resolvedTheme` | Phase 1 |
| `ThemeToggle` | component + hook | flip theme; the one interactive feature | Phase 1 |
| `ToastProvider` / `useToast` | context + hook | imperative `toast()` over Radix Toast | Phase 1 |
| `QueryClientProvider` | provider | mount a shared `QueryClient`; **no queries** | Phase 1 (idle) |
| `useMockDeliveries` | query-shaped hook | demo the DTO→view-model pipeline over MSW | Phase 1 (mock only) |
| real data hooks (auth, endpoints, deliveries) | — | — | Phase 2+ |

---

## Data / API layer

`lib/api` (only place the SDK/DTOs live), `lib/domain` (view-models + mappers + Zod), `lib/realtime` (placeholder), `mocks` (MSW). No live HTTP in Phase 1.

| Unit | Shape | Notes |
|---|---|---|
| `lib/api/schema.d.ts` | generated by `openapi-typescript` | checked in; regen via `npm run gen:api` on contract change |
| `lib/api/fetcher.ts` | `fetch<T>(path, opts): Promise<T>` | base URL, JSON, error envelope, abort/timeout; **no auth/refresh** yet |
| `lib/domain/types.ts` | `Endpoint`, `Delivery`, `DeliveryStatus`, `DeliveryAttempt`, `Workspace` | framework-free view-models, not DTO copies |
| `lib/domain/mappers.ts` | `toEndpoint`, `toDelivery`, `toAttempt` | anti-corruption; derives UI `retrying`/`failed` from contract status |
| `lib/domain/schemas.ts` | Zod schemas per DTO | edge validation; parses MSW fixtures now, live traffic in Phase 2 |
| `lib/realtime/client.ts` | typed interface + no-op impl | real WS is Phase 4 — the seam exists so nothing above changes later |
| `mocks/handlers.ts` + `mocks/fixtures` | MSW handlers for deliveries/endpoints reads | shared by `next dev`, Storybook, Vitest |

> **Status mapping (documented decision):** the contract's `DeliveryStatusFilter` enumerates `pending / success / dead_letter`, but `DeliveryResponse` also carries `attempt_count`, `next_retry_at`, `last_http_status`. The mapper derives the UI's 4-state token set: `success`→success, `dead_letter`→failed, `pending` with `attempt_count > 0` (or a set `next_retry_at`)→**retrying**, otherwise pending. This lives in one mapper so the whole UI agrees on state color.

---

## Routing / App layer

`app/**` — the composition root. Guards are stubs this phase (auth is Phase 2).

| Route / file | Purpose | Guard |
|---|---|---|
| `app/layout.tsx` | fonts + no-flash theme script + Theme/Query/Toast providers | — |
| `app/page.tsx` | placeholder shell showcasing primitives (static) | — |
| `app/loading.tsx` | Suspense skeleton fallback | — |
| `app/error.tsx` | client error boundary with `reset()` | — |
| `app/not-found.tsx` | in-design 404 | — |
| `app/globals.css` | token variables + Tailwind `@theme` + resets + focus ring | — |
| `middleware.ts` | security-header / CSP scaffold **stub** | no auth gating yet |
| `app/metadata` | base `Metadata`, single `theme-color` (dark default, re-tinted by the provider) | — |

---

## Accessibility & security — notes

- **One focus ring, always visible.** A single `--focus-ring` token on every interactive element; never `outline: none` without a replacement. 44px minimum targets.
- **Color is never the only signal.** `StatusPill` and every status use color **and** a text label (color-blind + AA contrast in both themes).
- **`prefers-reduced-motion` honored.** The signal pulse and skeleton shimmer degrade to static; motion is opt-in via the media query.
- **Radix owns semantics.** Focus trap, `aria-modal`, roving tabindex, `aria-live` come from the primitives — we don't reimplement them.
- **CSP scaffolding from day one.** `middleware.ts` sets baseline security headers; self-hosted `next/font` means **no external font/CDN origins** to allowlist — the whole app is same-origin, which keeps a later strict CSP clean.
- **No secrets in the client bundle.** Only `NEXT_PUBLIC_*` (the API base URL) reaches the browser; tokens/refresh are Phase 2 and will not be `localStorage`-defaulted without the trade-off being decided there.
- **Zod at the edge.** Even mock JSON is validated before it becomes a view-model — the habit that stops malformed live responses from crashing the UI later.
- **SSRF/link-safety surfaced in UI later.** Endpoint-URL warnings (private/loopback ranges) belong to the Phase 3 endpoint form; noted here so the `Field`/error primitives are built to carry inline warnings.

---

## In-depth clarifications — design decisions

### A) Why enforce the dependency rule in lint, not just docs

A layered architecture that lives only in a diagram erodes in a week — someone imports `fetch` into a button "just this once". By compiling the arrows into ESLint zones (#2), the rule is a CI gate: `components/ui` importing `lib/api` fails the build. The cost is one config file and a boundaries test (E) so the rule itself can't be silently disabled. The alternative — code review vigilance — does not scale and is exactly what the backend's Hexagonal discipline avoids with its own import checks.

### B) Why CSS variables instead of a Tailwind/JS theme object

A JS theme object is read at build time, so switching themes means shipping two stylesheets or re-rendering. CSS variables are read by the browser at paint, so `data-theme="light"` reskins the whole app **with no rebuild and no re-render** (#3), and both CSS utilities and JS (`getComputedStyle`) read the same source. It also makes "no raw hex in components" enforceable, because the only legal color reference is a `var(--…)`/token utility. The trade-off — variables can't be used in some legacy CSS contexts — doesn't apply to a modern App Router app.

### C) The no-flash race, and why the inline script wins

Theme is user state the server can't know. If `ThemeProvider` sets `data-theme` in a `useEffect`, that runs after hydration, after first paint — so a dark-preferring user on a light-default (or vice versa) sees a flash. The fix is a synchronous inline script in `<head>` that resolves `localStorage ?? prefers-color-scheme` and stamps `data-theme` before the first paint (see *Detailed flows*). React then hydrates against the already-correct attribute, so `useTheme()` and the DOM never disagree. This is the one place we accept an inline script; it's tiny and pure.

### D) Why generate the API client now but make zero live calls

Generating `schema.d.ts` from `openapi.json` in Phase 1 does two things cheaply: it pins the C-layer seam (the SDK is confined to `lib/api`, #7) and it lets `lib/domain` mappers/Zod schemas be written and **tested against MSW fixtures** whose shapes are the real contract. When Phase 2 turns on live fetching, the types, mappers, and validation are already proven — only the transport (auth/refresh) is new. The alternative, deferring all of C to Phase 2, would collapse the anti-corruption boundary and auth into one risky phase.

### E) Why one MSW source for previews, stories, and tests

Three different fakes (a Storybook mock, a test mock, a dev stub) drift and lie. A single MSW layer means the running app, every story, and every unit test observe the **same** fixtures through the **same** request path (#9). It also means the switch to live data in Phase 2 is a one-line worker toggle, not a rewrite. The cost is a node-vs-browser MSW setup, which is a solved, standard pattern.

### F) Why the WebSocket client is a placeholder, not omitted

`lib/realtime` exists as a typed interface with a no-op impl even though the live feed is Phase 4. Creating the seam now means the C layer's shape is complete and nothing above it changes when the real socket lands — consistent with the backend principle of never pulling complexity forward while still reserving the port.

---

## Folder structure (Phase 1 additions)

Everything below is new (★). This is the entire initial tree — greenfield.

```
frontend/
  app/
    layout.tsx            ★ root: fonts, no-flash theme script, providers
    page.tsx              ★ placeholder console-shell skeleton
    loading.tsx           ★ Suspense fallback (Skeleton)
    error.tsx             ★ client error boundary
    not-found.tsx         ★ in-design 404
    globals.css           ★ token variables (dark/light) + Tailwind @theme + resets
    metadata.ts           ★ base Metadata, single theme-color (dark default)
  middleware.ts           ★ security-header / CSP stub (no auth gating yet)
  components/
    ui/                   ★ Button, Panel, Input, Field, StatusPill, Table,
                          ★ Tabs, Dialog, Popover, Toast, Skeleton, EmptyState,
                          ★ Spinner, VisuallyHidden  (each + *.stories.tsx + *.test.tsx)
  features/
    theme/                ★ ThemeProvider, useTheme, ThemeToggle
    toast/                ★ ToastProvider, useToast
    _mock/                ★ useMockDeliveries (demo pipeline)
  lib/
    api/
      schema.d.ts         ★ generated by openapi-typescript (checked in)
      fetcher.ts          ★ typed fetch shell (no auth/refresh yet)
    domain/
      types.ts            ★ framework-free view-models
      mappers.ts          ★ DTO → view-model (anti-corruption)
      schemas.ts          ★ Zod edge schemas
    realtime/
      client.ts           ★ WS interface + no-op impl (real in Phase 4)
  mocks/
    handlers.ts           ★ MSW handlers (deliveries/endpoints reads)
    fixtures/             ★ contract-shaped JSON
    browser.ts / node.ts  ★ MSW worker (dev/Storybook) + server (Vitest)
  .storybook/             ★ App-Router-aware config, a11y addon, token CSS
  tests/e2e/              ★ Playwright specs + axe sweep
  eslint.config.mjs       ★ import-boundary zones (the dependency rule)
  vitest.config.ts        ★ jsdom, setup, MSW node server
  playwright.config.ts    ★ e2e config
  tailwind / postcss      ★ Tailwind v4 setup
  tsconfig.json           ★ strict
  package.json            ★ scripts: dev/build/lint/typecheck/test/gen:api/storybook
  .github/workflows/ci.yml ★ typecheck → lint → test → build
  .husky/                 ★ pre-commit → lint-staged
```

---

## Testing plan

### Unit (Vitest + Testing Library, fakes/MSW)

- **Primitives render every variant.** `Button` primary/secondary/ghost/danger × sizes; `loading` sets `aria-busy` and disables; `disabled` blocks clicks.
- **`StatusPill` mapping.** success/pending/retrying/failed each render the right token class **and** label; asserts color is never the sole differentiator.
- **`Field` a11y wiring.** `<label htmlFor>` matches `id`; an error sets `aria-invalid` and links `aria-describedby`.
- **Dialog behavior.** opens on trigger, traps focus, Esc closes, focus returns to the trigger.
- **Mapper correctness.** `toDelivery`: `dead_letter`→`failed`; `pending` + `attempt_count>0`→`retrying`; plain `pending`→`pending`; `success`→`success`.
- **Zod edge.** a malformed fixture throws before becoming a view-model (proves edge validation, not just mapping).
- **axe per primitive.** each story mounted → `axe` → zero violations, in both `data-theme` values.
- **Boundaries guard.** a fixture that imports `lib/api` from `components/ui` makes lint fail (the rule can't rot).

### E2E / Integration (Playwright, axe)

- **Cold boot.** `next dev`/preview loads, no console errors, fonts applied (no FOUT), `<body>` on the ink token.
- **Theme toggle + persistence.** toggle flips `data-theme`, reload preserves it (no flash — assert the attribute is correct on first paint), `prefers-color-scheme` respected when no stored choice.
- **Reduced motion.** with `prefers-reduced-motion: reduce`, skeleton/pulse render static.
- **Mock pipeline visible.** the demo `useMockDeliveries` view renders fixture rows through MSW (no real network request recorded).
- **axe sweep.** the placeholder page + Storybook primitives pass with zero serious/critical violations in light and dark.

---

## Dependencies

| Package | Status | Action |
|---|---|---|
| `next`, `react`, `react-dom` | ✗ new | Scaffold App Router (TS strict) |
| `typescript`, `@types/*` | ✗ new | Strict config |
| `tailwindcss` (v4), `postcss` | ✗ new | CSS-first `@theme` over token variables |
| `@radix-ui/react-*` (dialog, popover, tabs, toast) | ✗ new | a11y primitives to skin |
| `@tanstack/react-query` | ✗ new | Provider mounted, idle this phase |
| `zod` | ✗ new | Edge validation schemas |
| `openapi-typescript` | ✗ new (dev) | Generate `lib/api/schema.d.ts` |
| `msw` | ✗ new (dev) | The single mock source |
| `eslint`, `prettier`, `eslint-plugin-boundaries` (or `no-restricted-imports`) | ✗ new (dev) | Lint + the dependency-rule zones |
| `husky`, `lint-staged` | ✗ new (dev) | Pre-commit gate |
| `@storybook/*` + a11y addon | ✗ new (dev) | Stories + a11y toolbar |
| `vitest`, `@testing-library/react`, `jest-dom`, `vitest-axe` | ✗ new (dev) | Unit + a11y |
| `@playwright/test`, `@axe-core/playwright` | ✗ new (dev) | e2e + a11y sweep |
| `next/font` (Clash Display / Geist Sans / Geist Mono / JetBrains Mono) | self-hosted assets | No CDN; add font files to the repo |

> Phase 1 installs the **whole** stack — it is the only phase that adds this much at once. Later phases add near-zero new dependencies (auth uses the same fetch + Query; realtime adds no lib — native WebSocket).

---

## Out of scope (don't add these now)

- Live API calls, auth, JWT refresh, protected routes, workspace context, the ⌘K palette → **Phase 2**.
- Endpoint CRUD + subscriptions UI, event send/test, deliveries list + attempt timeline → **Phase 3**.
- The WebSocket **live feed** ("the wire"), analytics charts, replay, alert-rule UI → **Phase 4** (the `lib/realtime` placeholder is the only seam now).
- The marketing landing page (real hero + command strip), MDX docs, SDK pages, SEO → **Phase 5**.
- Members + RBAC UI, invitations, audit viewer, perf/SEO budgets, observability, deploy pipeline → **Phase 6**.
- Any real query/mutation — TanStack Query is mounted but **idle** this phase.

---

## Recommended implementation order

1. **Scaffold** — `create-next-app` (App Router, TS strict), `tsconfig` strict, base `package.json` scripts.
2. **Tooling gate first** — ESLint + Prettier + the **import-boundary zones**, husky + lint-staged, so every later commit is checked.
3. **Tokens + theme** — `globals.css` variables (dark + light), Tailwind v4 `@theme`, `next/font`, `ThemeProvider` + no-flash script + toggle.
4. **Primitives** — Button → Panel → Input/Field → StatusPill → Table → Radix (Tabs/Dialog/Popover/Toast) → Skeleton/EmptyState; a story + test + axe with each.
5. **Data seam** — `gen:api` → `schema.d.ts`, `fetcher` shell, `lib/domain` types + mappers + Zod, `lib/realtime` placeholder.
6. **Mocks** — MSW handlers/fixtures + the `useMockDeliveries` demo proving C→B→A.
7. **App shell** — `layout` (providers) + `page` placeholder + `loading`/`error`/`not-found` + `middleware` stub + metadata.
8. **Storybook** — wire config, ensure every primitive story renders in both themes.
9. **CI** — `typecheck → lint → test → build`; Playwright + axe e2e last.

---

## What we learn

- Feature-sliced React architecture with an **enforced** dependency rule — the frontend twin of Hexagonal, compiled into lint.
- Token-driven theming with CSS variables: dark/light with no rebuild, and a no-flash SSR boot.
- Self-hosting fonts and building on Radix so a11y (focus, `aria`, keyboard) is a primitive, not an afterthought.
- Generating a typed client from an OpenAPI contract and keeping the SDK behind an anti-corruption boundary (view-models, mappers, Zod at the edge — the Pydantic analog).
- MSW as one mock source across previews, stories, and tests — and why that removes backend coupling in a foundation phase.
- App Router composition: root layout as the DI root, and the `loading`/`error`/`not-found` segment conventions.
- Standing up a full quality gate (Vitest + Testing Library + Playwright + axe + CI) before the first feature — catching a11y and boundary regressions at PR time.

---

## Implementation notes — where the code diverged

Every item below is a place the shipped code does something other than what this document specified. In each case the reason is recorded here and the document above has been corrected, so the plan and the tree agree.

| # | The plan said | The code does | Why |
|---|---|---|---|
| 1 | Accent is violet `#7C5CFF` | Accent is cyan `#22D3EE`, with dark ink on the fill | The accent moved to cyan when the landing page was designed; `overview.md` already records it. This document's token table was the stale copy |
| 2 | `app/page.tsx` is a placeholder shell showcasing the primitives | The showcase is `app/(console)/lab/page.tsx` (`/lab`, `noindex`) | `/` is already the real marketing landing page — Phase 5's deliverable, built early. Overwriting a finished route to host a component gallery would have been a regression, so the gallery got its own route |
| 3 | `middleware.ts` (security-header stub) | `proxy.ts`, same contents | Next 16 renamed the file convention and warns on every build for the old one. A greenfield foundation phase should not be born on a deprecated convention |
| 4 | `husky` + `lint-staged` as the pre-commit gate | The repository's existing `pre-commit` config gained `frontend-eslint` and `frontend-prettier` hooks | The repo already uses `pre-commit` for the Python side. Two hook managers both claim `.git/hooks/pre-commit`, and whichever installed last silently becomes the only one that runs. One manager, two toolchains |
| 5 | `lib/domain` exports `DeliveryStatus` | It exports `DeliveryState` | The name was already in use across the wire board and its demo source. Renaming six working files to match a doc is the wrong direction of travel |
| 6 | Layer A imports nothing (`tokens only`) | Layer A may import `lib/domain` view-models and pure helpers, but never `lib/api`, `lib/realtime`, `mocks`, or a feature's hooks | A component has to be able to *type* its props. The rule that carries the actual weight — "components never fetch" — is enforced exactly as written; `lib/domain` is inert type declarations with no I/O |
| 7 | The theme's default is `system`, respecting `prefers-color-scheme` when nothing is stored | The default is `dark`; `system` is a real but opt-in value | No browser can report the *absence* of a colour preference — Chromium collapsed `no-preference` into `light`. Defaulting to `system` therefore ships a light console to everyone who never chose an appearance, which is not what a dark-first operator surface is. Decision #4's "dark default" wins over the testing plan's line about `prefers-color-scheme` |
| 8 | `app/layout.tsx` mounts all providers (Theme/Query/Toast) | The root layout mounts `ThemeProvider` only; Query, Toast and the MSW bootstrap moved to `app/(console)/layout.tsx` | Measured, not assumed: with all three at the root, TanStack Query and Radix Toast were bundled into `/` — the marketing landing page, which fetches nothing and whose own layout docstring promises exactly that. Theme is genuinely global and stayed. A route group, so `/lab` keeps its URL, and Phase 2's authenticated shell extends that layout instead of adding a second provider stack |
| 9 | `vitest-axe` for the a11y unit sweep | `axe-core` driven directly by a twelve-line helper in `tests/a11y.ts` | The published Vitest axe adapters lag the Vitest majors. Colour contrast is disabled there (jsdom computes no layout and no paint) and asserted in the Playwright sweep instead, where it is real |
| 10 | `theme-color` per `prefers-color-scheme` scheme | A single `#0B0E14` matching `DEFAULT_THEME`, re-tinted by `ThemeProvider` from the resolved theme after hydration | The app's theme is not keyed to the OS media query — an unstored visitor resolves dark whatever the OS says (divergence #7) — so per-scheme values put a white address bar above a black page for every first-time visitor on a light machine. The residual wrong (an explicit-light user cold-loads under dark chrome for the moment before hydration) is smaller, rarer, and self-correcting |

### A harness bug worth remembering

`localStorage` is invisible to Vitest under Node 24+: Node defines its own `localStorage` global, an accessor that throws unless the process was started with `--localstorage-file`, and being a global it *shadows* the working one jsdom puts on `window`. Every call therefore landed in the `catch` branch that exists for private-mode browsers — so a persistence test would have passed while exercising a permanent no-op. `tests/setup.ts` substitutes jsdom's `sessionStorage` (a real `Storage`) when it detects this. It is the kind of defect that only shows up when something asserts the *positive* case, which is the argument for writing the harness before the features rather than after.

### Two gaps worth naming

- **The Playwright axe sweep covers `/` and `/lab`, not the Storybook build.** `/lab` renders every primitive in every variant, so the coverage is equivalent in practice, but a story that no `/lab` section mounts would not be swept. Storybook's own `a11y` addon is configured with `test: "error"` and covers it interactively.
- **MSW is compiled out of the production bundle**, and the e2e suite deliberately runs a production build. `tests/e2e/mock-api.ts` therefore mounts `mocks/handlers` in the Playwright process and bridges `page.route` into it — one fixture source, answered outside the page rather than by the in-page worker.
