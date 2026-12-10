# Hookforge Frontend — Overview & Architecture

> **Goal:** A Next.js frontend for Hookforge — a public marketing site plus an authenticated developer dashboard — built in **6 phases** (`docs/frontend/faza1.md` … `faza6.md`), mirroring the backend's phased, layered discipline.

The frontend is **greenfield**. It consumes the existing FastAPI backend through its contract in [`openapi.json`](../../openapi.json) (endpoints, `events/send`, deliveries, auth, API keys, alerts, replay, WebSocket, members/invitations/audit). Where the backend is Hexagonal (Ports & Adapters + DDD), the frontend uses a **feature-sliced, layered architecture with a strict dependency rule** — the same idea expressed for a React app.

---

## Design direction — "Signal Room"

A complete break from a light, minimal accent-on-white look. The metaphor: **a webhook is a signal traveling a wire**, and the UI is a calm, high-contrast **operator console** that shows signals moving and landing. Dark-first, data-dense, hairline-delineated panels, tabular numerics, keyboard-first (⌘K). This is the design thesis; it is easy to tune before implementation.

**Signature element — "the wire":** a live delivery board where nodes (*your app → Hookforge → your endpoints*) light up as deliveries flow and pulse color by state. In the marketing hero it's a live board; in the dashboard it's the real-time feed (Phase 4). The install command appears as a **redesigned dark command strip**, not a light tabbed terminal.

### Tokens (single source of truth — CSS variables; no raw hex in components)

| Role | Dark (default) | Notes |
|---|---|---|
| Ink / page | `#0B0E14` | operator-console ground |
| Panel | `#12161F` | cards, surfaces |
| Raised | `#171D28` | popovers, elevated |
| Hairline border | `#232B3A` | 1px delineation everywhere |
| Text / muted / faint | `#EAEEF7` / `#9AA4B8` / `#828894` | faint lifted from `#5C6474` for AA — see note below |
| **Accent (interactive)** | **`#22D3EE` cyan** | CTAs, links, focus ring |
| Secondary (energy) | `#FF7A59` coral | highlights, the "live" pulse |

> **`--faint` was raised to meet AA.** The originally specced `#5C6474` / `#8A93A6` measured 2.7–3.3:1 against the surfaces it actually sits on, while this doc also promises WCAG AA — the two requirements contradicted each other. The token now ships as `#828894` (dark) / `#6A7180` (light), which clears 4.5:1 on `--panel`, `--raised`, `--ink` *and* the terminal title bar's `color-mix(hairline 26%)` blend. It carries genuine small text (10px board captions and node labels, the 12px terminal title, 13px step numbers, the footer copyright), so the worst-case surface is the one that sets the value.

> The accent moved from the original violet `#7C5CFF` to cyan `#22D3EE` when the landing page was designed. Because cyan is a light hue, accent buttons carry **dark ink** (`--accent-ink` `#05171D`), never white. The light theme's accent is the darker `#0E8FA6`.

**Semantic status** (separate from the accent — encodes delivery state, not decoration): success `#3FB950` · pending `#58A6FF` · retrying `#E3B341` · failed / dead-letter `#F85149`. These map 1:1 to `MessageDelivery` states. The light theme uses darker equivalents (`#1A7F37` · `#2563EB` · `#8A5A00` · `#D1242F`).

> **Some roles are token *pairs*, and the reason is always contrast.** A colour has no single contrast answer: a fill is judged against the ink written on it, text against the surface behind it. Three pairs exist for that and nothing else — `--accent` / `--accent-text` (the fill accent measures 3.6:1 as small text on light ink, so link text and eyebrows take the darker `#0B7285`), `--status-*` / `--status-*-text` (the `StatusPill` writes a status colour on a 16% wash of itself, which three of the four light tokens failed), and `--danger-ink` (the failed red takes dark ink in the dark theme and white in light). Values are measured, and the Playwright axe sweep runs with `color-contrast` enabled in both themes to keep them measured.

> **The theme default is `dark`, not `system`.** No browser can report the *absence* of a colour preference — Chromium collapsed `no-preference` into `light` — so "follow the OS until told otherwise" would ship a light console to everyone who never chose an appearance. `system` remains a real, selectable value; it is just not the default. See `frontend/features/theme/theme-script.ts`.

**Light theme** is a first-class token set (not a naive inversion). **Type:** display *Clash Display* (used with restraint), body *Geist Sans*, mono *Geist Mono* / JetBrains Mono (used heavily — the dev-tool voice), all self-hosted via `next/font`; `tabular-nums` for every metric. **Motion:** one orchestrated moment (the signal pulse), everything else restrained; `prefers-reduced-motion` honored. One visible focus ring, 44px targets, WCAG AA.

---

## Architecture — the dependency rule

Arrows point **outside → inside**, exactly like the backend. Components never fetch; hooks never render; only the API adapter speaks HTTP/WS.

```
        ┌───────────────────────────────────────┐
        │  D. Routing / App  (app/**)           │  ← routes, layouts, middleware, composition root
        │  ┌─────────────────────────────────┐  │
        │  │  B. Features / State            │  │  ← hooks, TanStack Query, context (the "use cases")
        │  │  ┌───────────────────────────┐  │  │
        │  │  │  A. UI / Components        │  │  │  ← design-system primitives + feature views
        │  │  │  (pure, no data, no rules) │  │  │     the framework-free "domain-ish" core of the UI
        │  │  └───────────────────────────┘  │  │
        │  └─────────────────────────────────┘  │
        └───────────────────────────────────────┘
                          │
        ┌───────────────────────────────────────┐
        │  C. Data / API adapter (lib/api,       │  ← typed client from openapi.json, Zod at the edge,
        │     lib/realtime, lib/domain)          │     DTO→view-model mappers, WS client, token refresh
        └───────────────────────────────────────┘
```

**Layer ↔ backend mapping** (every phase doc uses these A–E names in its checklist):

| FE layer | Owns | Backend analog |
|---|---|---|
| **A. UI / Components** | `components/ui` primitives + `features/*/components`; presentational only | Domain purity + thin Presentation |
| **B. Features / State** | `features/*/hooks`, queries/mutations, context, view-model logic — "hooks conduct, components render" | Application use cases |
| **C. Data / API** | `lib/api` typed client (from `openapi.json`), **Zod** runtime validation at the edge (the Pydantic analog), `lib/domain` types + mappers (anti-corruption — no SDK type leaks up), `lib/realtime` WS | Infrastructure ports/adapters |
| **D. Routing / App** | `app/**` routes, layouts, middleware, metadata; per-request composition root | Presentation wiring / DI |
| **E. Tests** | Vitest + Testing Library (fakes / MSW), Playwright (e2e), axe (a11y) | pytest unit + integration |

**Stack:** Next.js (App Router) · React · TypeScript (strict) · Tailwind CSS v4 (tokens) · Radix UI (a11y primitives) · TanStack Query (server state) · Zod (edge validation) · `openapi-typescript` generated client · native WebSocket · Vitest / Testing Library / Playwright / axe · Storybook · MDX (docs) · Vercel or static/Docker.

**Folder skeleton:**

```
app/            routes, layouts, middleware.ts, metadata      (D)
components/ui/  Button, Panel, StatusPill, Table, Tabs, …     (A)
features/       auth/ endpoints/ deliveries/ analytics/ …     (A+B: components/ hooks/ api/ types/)
lib/api/        generated client, fetcher, auth-refresh       (C)
lib/domain/     framework-free types + mappers                (C)
lib/realtime/   WebSocket client                              (C)
content/        MDX docs + marketing copy
```

---

## Roadmap — 6 phases (mirrors the backend)

| Phase | Weeks | Focus | Mirrors backend |
|---|---|---|---|
| **1. Foundation & Design System** | 1-3 | Next.js + layered architecture, "Signal Room" tokens, UI primitives, tooling, CI, testing harness | Phase 1 (Foundation) |
| **2. Auth & App Shell** | 4-6 | Typed API client + JWT refresh, auth flows, protected routes, workspace context, app shell, ⌘K | Phase 2 (Auth) |
| **3. Endpoints & Deliveries** | 7-12 | Endpoint CRUD + subscriptions, event send/test, deliveries list + attempt timeline | Phase 3 (Engine) |
| **4. Live Dashboard & Analytics** | 13-17 | WebSocket live feed ("the wire"), analytics charts, replay, alert rules | Phase 4 (Dashboard) |
| **5. Marketing, Docs & SDKs** | 18-22 | Landing page (redesigned hero + command strip), MDX docs, SDK pages, SEO | Phase 5 (SDK & docs) |
| **6. Multi-tenant & Production** | 23-28 | Members + RBAC UI, invitations, audit viewer, a11y/perf/SEO, observability, deploy | Phase 6 (Production) |

**Principle (same as backend):** evolutionary architecture — start with a clean foundation and add a layer per phase; never pull complexity forward.

---

## What we learn

- Feature-sliced React architecture with an enforced dependency rule (the frontend twin of Hexagonal).
- A token-driven design system and a distinctive, self-authored visual identity ("Signal Room").
- Typed API integration from an OpenAPI contract, with Zod as the runtime edge (the Pydantic analog).
- Server-state management (TanStack Query), realtime over WebSockets, and resilient auth/refresh.
- Data visualization, accessibility, performance budgets, and production hardening for a real dashboard.
