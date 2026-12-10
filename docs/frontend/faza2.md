# Phase 2 — Auth & App Shell (Weeks 4-6)

> **Goal:** A user can register and log in; the session persists across reloads and silently refreshes; protected routes gate the dashboard; and the authenticated app shell — top bar, collapsible sidebar, workspace switcher, and ⌘K palette — is in place.

---

## What we're building

The first vertical slice that touches the backend. Phase 1 delivered a design system with no data behind it; Phase 2 builds the **Data / API layer** (the typed client, JWT refresh, Zod at the edge, error normalization) and the **auth feature** on top of it, then wraps the authenticated area in a real **app shell**. This is where the frontend's dependency rule earns its keep: the shell renders, hooks conduct, and only the API adapter speaks HTTP.

By the end of this phase the app must:

1. let a visitor **register** (`POST /auth/register`) and **log in** (`POST /auth/login`) with inline, Zod-driven form validation,
2. keep the **access token in memory** and the **refresh token in an httpOnly cookie** the browser JS can never read,
3. **silently refresh** — proactively before `expires_in`, and reactively on a `401` (refresh → retry once), with a single-flight guard so rotation never races,
4. **persist the session across reloads** by rehydrating the in-memory access token from the surviving refresh cookie at app boot,
5. **gate** every `(app)` route: an unauthenticated request to the dashboard redirects to `/login?next=…`, and a logged-in user hitting `/login` is bounced to the dashboard,
6. render the **app shell** — top bar (workspace switcher, ⌘K trigger, user menu), collapsible sidebar nav, global toasts, and standardized loading / empty / error states,
7. normalize every backend failure into a typed **`AppError`** and surface it correctly (field errors on forms, toasts elsewhere).

---

## Before you start — current state

The backend auth contract already exists and is frozen in [`openapi.json`](../../openapi.json): `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`. The frontend is **greenfield up to Phase 1** — the design system and tooling exist, but nothing talks to the backend yet. Phase 2 stands up the entire read/write path for the first time.

> **Contract note:** `securitySchemes` is **empty** in `openapi.json` — protected routes do not self-declare `Authorization`. The generated types therefore won't force a bearer; the fetcher attaches `Authorization: Bearer <access>` itself on every non-auth call. `TokenResponse` returns **both** `access_token` and `refresh_token` in the JSON body, and `RegisterResponse` returns **no tokens** (only `user_id`, `workspace_id`) — both facts drive decisions below.

| State                      | Status                                                                       | What remains for Phase 2                                                                      |
| -------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Backend `/auth/*` contract | ✔ Exists in `openapi.json` (`Login/Register/Refresh/Token/RegisterResponse`) | Generate types, hand-write Zod mirrors, build the BFF session routes that consume them        |
| Access + refresh tokens    | ✔ Returned in `TokenResponse` body                                           | Decide storage (in-memory + httpOnly cookie) and wire the refresh/rotation loop               |
| No data layer              | ✖ Nothing fetches yet                                                        | The typed fetcher over the generated client (401→refresh→retry, 429 backoff, Zod, `AppError`) |
| No auth feature            | ✖                                                                            | `SessionProvider`, `WorkspaceProvider`, login/register/logout mutations, guards               |
| No authenticated layout    | ✖ Only the public marketing tree is planned                                  | `(app)` route group, `middleware.ts`, the shell composition root                              |
| Workspace identity         | ⚠ No `/me` or workspace-list endpoint in the contract                        | Read `workspace_id` from JWT claims; switcher is a scaffold until Phase 6                     |

### Frontend that already exists (from Phase 1 — don't recreate it)

| Asset                                                                                                                                   | Where                                                     | What remains for Phase 2                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------- |
| UI primitives — `Button`, `Input`, `Field`, `Panel`, `Dialog`, `DropdownMenu`, `Toast`, `Skeleton`, `Tabs`, `StatusPill` (Radix-backed) | `components/ui/*`                                         | **Compose** them into forms and the shell — do not re-author primitives           |
| "Signal Room" tokens + light/dark theme (CSS variables, no raw hex)                                                                     | `app/globals.css`, `lib/theme`                            | Consume tokens in new components; wire the theme toggle into the user menu        |
| Self-hosted fonts (Clash Display / Geist Sans / Geist Mono via `next/font`)                                                             | `app/layout.tsx`                                          | Reuse; `tabular-nums` on any numerics in the shell                                |
| Layered folder skeleton (`app/ components/ features/ lib/`) + dependency-rule lint                                                      | repo root, `eslint` boundaries                            | Add `features/auth`, `lib/api`, `lib/domain` inside the existing rule             |
| `openapi-typescript` codegen script → `lib/api/schema.d.ts`                                                                             | `package.json` script, `lib/api`                          | Re-run against the current `openapi.json`; build the fetcher on top               |
| Test harness — Vitest + Testing Library + MSW, Playwright, axe; Storybook; CI                                                           | `vitest.config`, `playwright.config`, `.github/workflows` | Add MSW handlers for `/auth/*`, e2e specs, axe checks for the new screens         |
| Bare `QueryClientProvider` shell (TanStack Query installed, no queries yet)                                                             | `app/providers.tsx`                                       | Configure defaults (retry/`retryDelay` for 429), place under the session provider |

---

## Architecture decisions

The reasoning is the phase's real content — the _why_, because the tokens, providers, and routes are otherwise mechanical.

| #   | Decision                               | Choice                                                                                                                                      | Reasoning                                                                                                                                                                                                                        |
| --- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Where the access token lives           | **In memory only** (a module holder + React context) — never `localStorage`/`sessionStorage`                                                | Any XSS that can read `localStorage` steals a persisted token; an in-memory token dies on reload, so its short `expires_in` TTL is the whole exposure window.                                                                    |
| 2   | Where the refresh token lives          | **httpOnly, Secure, `SameSite=Lax` cookie** set by a Next **BFF** route handler                                                             | The backend hands the refresh token back in the JSON body; the BFF is the _only_ thing that ever holds it. httpOnly means browser JS — and any injected script — cannot read it.                                                 |
| 3   | Session operations proxy through a BFF | Next route handlers `POST /api/session/{login,refresh,logout}`                                                                              | `/auth/refresh` wants the refresh token **in the request body**, but the cookie is httpOnly and unreadable by the client. Only the server can read the cookie, call the backend, and rotate it. Data calls stay direct (bearer). |
| 4   | Persisting the session                 | **Silent refresh at boot** + a **proactive timer** at `expires_in − skew` + **reactive 401** fallback                                       | The refresh cookie survives a reload; on mount the app calls the BFF refresh once to rehydrate the in-memory access token → the session "persists" without ever storing the access token.                                        |
| 5   | Refresh concurrency                    | **Single-flight refresh** (one shared in-flight promise; a mutex)                                                                           | Rotation invalidates the old refresh token on every call. If two refreshes ran, the second would present an already-rotated token and be rejected → forced logout. One refresh, then all waiters retry once.                     |
| 6   | Runtime validation                     | **Zod schemas at the edge**, mirroring each `openapi` component; parse failure → `AppError('contract')`                                     | Generated types are _compile-time only_. Zod is the frontend's Pydantic: nothing unvalidated reaches a view-model, so a backend contract drift fails loudly at the adapter, not silently in a component.                         |
| 7   | Error shape                            | A single **`AppError` discriminated union** (`validation \| auth \| forbidden \| not_found \| rate_limit \| network \| contract \| server`) | Forms branch on `kind==='validation'` to map FastAPI `422 detail[].loc` onto fields; everything else becomes a toast. Status codes never leak into components.                                                                   |
| 8   | Rate limiting                          | Honor **`Retry-After`**; exp backoff + jitter for **idempotent GETs only**; mutations surface a toast, no silent retry                      | Mirrors the backend's Phase 2 rate limiter. Auto-retrying a non-idempotent `POST /events/send` on a 429 could double-dispatch — so only safe reads retry.                                                                        |
| 9   | Route topology                         | Two route groups — **`(marketing)`** (public) and **`(app)`** (authenticated) — with separate root layouts                                  | Clean provider isolation: marketing ships no auth/query providers; the `(app)` layout is the per-request composition root that mounts them and the shell.                                                                        |
| 10  | Where gating happens                   | **`middleware.ts`** does a cheap cookie **presence** check; the `(app)` server layout + API `401`s are the authoritative gate               | Middleware runs at the edge on every request — a backend round-trip there is a latency tax. Presence-only avoids it; real authorization is enforced server-side and by the API.                                                  |
| 11  | Workspace identity                     | Decode **JWT claims** (`workspace_id`, `sub`) client-side, display-only; switcher is a **scaffold**                                         | The contract has no `/me` or workspace-list endpoint. Claims give us enough to route and label; multi-workspace membership (and a real switcher) lands with members/invitations in Phase 6.                                      |
| 12  | Server-state ownership                 | **TanStack Query** is the only server-state owner; components never call the fetcher directly                                               | Enforces the dependency rule — "hooks conduct, components render." The fetcher is injected once; caching, retry, and invalidation live in one place.                                                                             |

---

## Expanded checklist

Phase 2 builds C→B→A→D→E: the data layer first (nothing works without the fetcher), then the auth feature, then the screens and shell, then routing, then tests.

### A. UI / Components

- [x] `LoginForm` — email + password fields, inline Zod errors, submit/pending/disabled states, server-error surfacing (`fieldErrors` → field, `errorMessage` → form banner: the hook unpacks the `AppError`, because a component may not import `lib/api` — divergence #7)
- [x] `RegisterForm` — email + password + `workspace_name`, password-strength hint, same error surfacing
- [x] `AuthCard` — the centered panel wrapper for both auth screens (hairline panel, brand mark, alt-action link)
- [x] `AppShell` — grid layout: `TopBar` + collapsible `Sidebar` + `<main>` content region
- [x] `TopBar` — brand mark, `WorkspaceSwitcher` slot, ⌘K trigger button, `UserMenu` slot
- [x] `Sidebar` — nav items (Endpoints, Deliveries, Analytics, Settings) with active state; collapse toggle; icon-only collapsed mode; state persisted. Below `md` it presents as the icon rail in CSS, because a phone is a viewport and not a choice
- [x] `WorkspaceSwitcher` — Radix `DropdownMenu`; renders the memberships `GET /me` returns (it read a JWT claim that does not exist until that endpoint landed — divergence #1) + an "Add workspace (Phase 6)" affordance that is `aria-disabled` rather than `disabled`, so the menu keeps something the keyboard can reach
- [x] `UserMenu` — Radix `DropdownMenu`: email label, theme toggle, "Log out"
- [x] `CommandPalette` — Radix `Dialog` + `cmdk`; ⌘K / Ctrl-K to open, Esc to close, fuzzy filter; renders from a command registry (scaffold: navigate, toggle theme, log out). At `components/ui/command-palette.tsx`, not `components/command/` — divergence #8
- [x] `Skeleton` variants + `EmptyState` + `ErrorState` (retry action) — the three standard async states _(primitives delivered in Phase 1 — assemble the composed states here)_
- [x] Global `<Toaster>` mount + `AppError → toast` presenter
- [x] `components/ui/*` primitives — _(delivered in Phase 1 — reference)_

### B. Features / State

- [x] `SessionProvider` / `useSession()` — holds the in-memory access token + decoded `Session` view-model; boot silent-refresh; proactive refresh timer; `status: 'loading' | 'authenticated' | 'anonymous' | 'unavailable'` — the fourth state is what stops a restarting API from reading as a sign-out and bouncing the user between the gate and the shell
- [x] `WorkspaceProvider` / `useCurrentWorkspace()` — the memberships `GET /me` returns; `setWorkspace` persists the choice in `localStorage` and mirrors it into `lib/api/active-workspace` for the `X-Workspace-Id` header (a cookie was the plan while the answer had to survive SSR; the query is the answer now)
- [x] `useLogin()` mutation — BFF `POST /api/session/login` → set in-memory token, seed the refresh timer, redirect to `next` or `/dashboard`
- [x] `useRegister()` mutation — register **and** the chained login, both inside `POST /api/session/register`, then redirect — divergence #6
- [x] `useLogout()` mutation — BFF `POST /api/session/logout` → clear in-memory token, cancel timer, `queryClient.clear()`, redirect to `/login`. Only on success: a revoke that never arrived cleared nothing, and saying otherwise leaves a live refresh token in a browser whose user believes they are out
- [x] `useCommandRegistry()` — register/deregister palette commands (so Phase 3+ features add their own)
- [x] `useToast()` — imperative toast API consumed by mutation `onError`
- [x] The **refresh mutex** (`getFreshAccessToken()`) — single-flight promise shared by the fetcher and the proactive timer, under a `navigator.locks` lease so a second *document* cannot rotate the cookie at the same time
- [x] TanStack Query defaults — 429-aware `retry`/`retryDelay`, `staleTime`, no-retry on 4xx except 429

### C. Data / API

- [x] `lib/api/schema.d.ts` — regenerate from `openapi.json` (`openapi-typescript`)
- [x] `lib/api/fetcher.ts` — typed fetch wrapper over the generated paths: attach bearer, `401 → refresh → retry once`, `429 → Retry-After backoff`, Zod-parse, throw `AppError`
- [x] `lib/api/errors.ts` — `AppError` union + `normalizeError(response)` (status → `kind`, and field errors out of **three** body shapes: the declared `HTTPValidationError.detail[]`, the joined string the app actually emits, and the code-only domain form — divergence #2)
- [x] `lib/api/auth-refresh.ts` — the single-flight refresh against the **BFF** route (not the backend directly)
- [x] `lib/api/schemas/auth.ts` — Zod: `LoginRequest`, `RegisterRequest`, `RegisterResponse`, `TokenResponse`, `RefreshRequest` (+ `lib/api/schemas/me.ts` for `MeResponse`)
- [x] `lib/domain/session.ts` — `Session` view-model + `decodeAccessToken(jwt) → claims` (unverified, display-only) mapper
- [x] The DTO → view-model mappers, at a different address than planned: `TokenResponse → { accessToken, expiresAt }` is `applySessionGrant` in `lib/api/auth-refresh.ts`, because `lib/api` may not import `lib/domain` and a token DTO is parsed on its way to a *cookie* rather than to a view-model; `RegisterResponse → { userId, workspaceId }` left with the cookie that needed it, once `/me` began answering both questions. The boundary the line exists for — no SDK type above `lib/domain` — is enforced by lint, and `lib/domain/mappers.ts` still holds the delivery-side mappers
- [x] BFF route handlers — `app/api/session/login/route.ts`, `refresh/route.ts`, `logout/route.ts`: read/write the httpOnly refresh cookie, call the backend, rotate, return only `{ accessToken, expiresIn }`. Two more than planned: `register/route.ts` (the chained login) and `me/route.ts` (the identity proxy — the browser has no other route to the API)
- [x] `lib/api/client-config.ts` — base URL, timeouts, `Origin`/`Sec-Fetch-Site` guard for BFF routes (CSRF)

### D. Routing / App

- [x] `proxy.ts` — Next 16's rename of `middleware.ts`, extended rather than replaced (divergence #5). Cookie-presence gate: unauthenticated `(app)` → `/login?next=…`; authenticated `/login|/register` → `/dashboard`; open-redirect-safe `next`; CSP nonce header — in two enforcing tiers, so the marketing landing stays statically rendered (divergence #10)
- [x] `app/(marketing)/layout.tsx` — public root layout (no auth/query providers) _(marketing pages themselves → Phase 5)_
- [x] `app/(app)/layout.tsx` — the composition root: server-read the marker cookie, mount `QueryProvider` → `ToastProvider` → `SessionProvider` → `WorkspaceProvider` → `CommandRegistryProvider` → `AppShell`. Query is outermost because the auth operations are mutations (divergence #9)
- [x] `app/(auth)/login/page.tsx`, `app/(auth)/register/page.tsx` — the auth screens
- [x] `app/(app)/dashboard/page.tsx` — a placeholder authenticated landing (fleshed out in Phase 4)
- [x] `app/(app)/loading.tsx` + `app/(app)/error.tsx` — route-level async states
- [x] `app/providers.tsx` — client provider tree — _(bare version delivered in Phase 1 — extend)_

### E. Tests

- [x] Unit — `normalizeError` (each status → correct `AppError.kind`; `422 detail` → field map), `decodeAccessToken`, mappers, refresh mutex (N callers → 1 refresh, and the cross-document lease)
- [x] Unit — `LoginForm`/`RegisterForm` validation, pending state, server-error rendering (Testing Library)
- [x] Integration (MSW) — `401 → refresh → retry once` succeeds; refresh fails → session cleared; 429 honors `Retry-After`; concurrent 401s trigger one refresh
- [x] E2E (Playwright) — register → auto-login → land on dashboard; reload persists session; logout clears it; deep-link to `(app)` while logged out → `/login?next` → back after login. Plus `fetch-policy.spec.ts`, which watches the 401 and 429 policies in composition — the one thing that needed a real authenticated data call, and therefore `GET /me`
- [x] a11y (axe) — login, register, shell, and open command palette pass; focus trap + Esc verified

---

## Detailed flows

### Login (browser → BFF → backend)

```
LoginForm submit
      │  { email, password }  (Zod-validated client-side)
      ▼
POST /api/session/login          (Next route handler — the BFF)
      │
      ▼
POST {BACKEND}/api/v1/auth/login  { email, password }
      │
      ├── 200 TokenResponse { access_token, refresh_token, expires_in }
      │       │
      │       ├── Set-Cookie: hf_rt=<refresh_token>; HttpOnly; Secure; SameSite=Lax; Path=/api/session
      │       └── respond → { accessToken, expiresIn }   (refresh_token NEVER sent to browser)
      │               │
      │               ▼
      │        SessionProvider stores accessToken in memory,
      │        schedules refresh at (now + expiresIn − skew),
      │        redirect → next ?? /dashboard
      │
      └── 401 → AppError('auth') → form banner "Invalid email or password"
```

> **Register differs:** `POST /auth/register` returns `RegisterResponse` (no tokens). `useRegister()` therefore **chains** a login call with the same credentials before redirecting, so the user is authenticated in one step.

### Silent refresh (single-flight) — the `401 → refresh → retry once` handshake

```mermaid
sequenceDiagram
    participant C as Component/Hook
    participant F as fetcher (C-layer)
    participant M as refresh mutex
    participant B as BFF /api/session/refresh
    participant API as Backend

    C->>F: GET /endpoints (Bearer stale)
    F->>API: request
    API-->>F: 401
    F->>M: getFreshAccessToken()
    M->>B: POST /api/session/refresh (httpOnly cookie)
    B->>API: POST /auth/refresh { refresh_token }
    API-->>B: 200 TokenResponse (rotated refresh_token)
    B-->>M: { accessToken, expiresIn } + Set-Cookie (new rt)
    M-->>F: accessToken
    F->>API: retry GET /endpoints (new Bearer)
    API-->>F: 200 → Zod parse → view-model
    Note over M: concurrent 401s AWAIT the same promise → one refresh, then each retries once
```

> **Why single-flight:** rotation means each `/auth/refresh` mints a new refresh token and invalidates the previous one. Two overlapping refreshes → the second sends a dead token → `401` → forced logout. The mutex collapses N concurrent 401s into one refresh; every waiter then retries its original request exactly once. A second 401 after the retry is terminal → clear session, redirect to `/login`.

### Session lifecycle

```mermaid
stateDiagram-v2
    [*] --> Booting: app mount
    Booting --> Authenticated: silent refresh OK (cookie valid)
    Booting --> Anonymous: no/invalid cookie
    Anonymous --> Authenticated: login / register+login
    Authenticated --> Refreshing: proactive timer OR reactive 401
    Refreshing --> Authenticated: refresh OK (token rotated)
    Refreshing --> Anonymous: refresh 401 (reuse/expired) → clear + redirect
    Authenticated --> Anonymous: logout (BFF revokes + clears cookie)
```

### Route gating (middleware)

```
Request → middleware.ts
      │
      ├── path in (app)/* ?
      │     ├── hf_rt cookie present? ── no ─→ 302 /login?next=<safe path>
      │     └── yes ─→ next()   (authoritative check = server layout + API 401)
      │
      └── path == /login|/register ?
            └── hf_rt present? ── yes ─→ 302 /dashboard
                                └── no ─→ next()
```

> **Note:** `middleware.ts` never calls the backend — it only checks the cookie's presence (cheap, edge-safe). A present-but-expired cookie still passes middleware; the `(app)` server layout's silent refresh (or the first API `401`) catches it and redirects. `next` is validated to be a same-origin relative path (`^/(?!/)`) before any redirect — open-redirect protection.

---

## Token storage — the security core of this phase

Three places a token could live, and why we split them:

| Store                             | Holds             | XSS-readable?                 | CSRF-exposed?   | Verdict                                               |
| --------------------------------- | ----------------- | ----------------------------- | --------------- | ----------------------------------------------------- |
| `localStorage` / `sessionStorage` | —                 | **Yes** (any injected script) | No              | ✖ Never — a single XSS exfiltrates a long-lived token |
| httpOnly cookie                   | **refresh token** | **No**                        | Yes (mitigated) | ✔ For the long-lived, high-value token                |
| JS memory (module + React state)  | **access token**  | Yes, but dies on reload       | No              | ✔ For the short-lived token (`expires_in`)            |

The result: an XSS can, at worst, read the in-memory access token for its brief TTL — it cannot steal the refresh token (httpOnly) or mint new access tokens (that needs the cookie, and the BFF's `Origin` check). CSRF against the cookie-bearing BFF routes is blocked by `SameSite=Lax` **plus** an `Origin` / `Sec-Fetch-Site` assertion on `/api/session/*`. Data calls carry a bearer header (not a cookie), so they are structurally immune to CSRF.

---

## UI / Components layer

| Component                                     | Kind           | Props / notes                                                                               |
| --------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------- |
| `AuthCard`                                    | container      | `title`, `footer` (alt-action link); hairline panel, brand mark                             |
| `LoginForm`                                   | presentational | `onSubmit(values)`, `pending`, `error?: AppError`; renders field errors from `error.fields` |
| `RegisterForm`                                | presentational | `+ workspace_name`, password-strength meter; same error contract                            |
| `AppShell`                                    | layout         | `children`; CSS grid — top bar (row) × sidebar/main (cols)                                  |
| `TopBar`                                      | presentational | slots: `workspaceSwitcher`, `commandTrigger`, `userMenu`                                    |
| `Sidebar`                                     | presentational | `items: NavItem[]`, `collapsed`, `onToggle`; active via `usePathname`                       |
| `WorkspaceSwitcher`                           | presentational | `current`, `workspaces` (len 1 in P2), `onSelect`; Radix `DropdownMenu`                     |
| `UserMenu`                                    | presentational | `email`, `onToggleTheme`, `onLogout`; Radix `DropdownMenu`                                  |
| `CommandPalette`                              | presentational | `commands: Command[]`, `open`, `onOpenChange`; Radix `Dialog` + `cmdk`                      |
| `EmptyState` / `ErrorState` / `SkeletonBlock` | presentational | standardized async states; `ErrorState` takes `onRetry`                                     |

> All new components are pure — no `fetch`, no TanStack hooks. They receive data and callbacks from B-layer hooks (dependency rule).

---

## Features / State layer

| Hook / provider                             | Type      | Responsibility                                                                |
| ------------------------------------------- | --------- | ----------------------------------------------------------------------------- |
| `SessionProvider` / `useSession`            | context   | in-memory access token, `Session` VM, boot refresh, proactive timer, `status` |
| `WorkspaceProvider` / `useCurrentWorkspace` | context   | current `workspace_id`, `setWorkspace` (cookie), scaffolded list              |
| `useLogin`                                  | mutation  | BFF login → seed session → redirect                                           |
| `useRegister`                               | mutation  | BFF register → **chain** login → redirect                                     |
| `useLogout`                                 | mutation  | BFF logout → clear memory + timer + `queryClient.clear()` → redirect          |
| `getFreshAccessToken`                       | singleton | single-flight refresh promise (shared by fetcher + timer)                     |
| `useCommandRegistry`                        | context   | register/deregister palette commands                                          |
| `useToast`                                  | hook      | imperative toasts; `AppError` presenter                                       |

---

## Data / API layer

### Client methods

| Method                           | Talks to                       | Returns / throws                                           |
| -------------------------------- | ------------------------------ | ---------------------------------------------------------- |
| `fetcher<T>(path, init, schema)` | backend (bearer)               | Zod-parsed `T`; throws `AppError`; runs the 401/429 policy |
| `sessionLogin(body)`             | **BFF** `/api/session/login`   | `{ accessToken, expiresIn }`                               |
| `sessionRefresh()`               | **BFF** `/api/session/refresh` | `{ accessToken, expiresIn }` (single-flight)               |
| `sessionLogout()`                | **BFF** `/api/session/logout`  | `204`                                                      |

### Zod schemas (edge validation) & mappers

| Zod schema                  | Mirrors (`openapi`)   | Mapper → view-model                                                           |
| --------------------------- | --------------------- | ----------------------------------------------------------------------------- |
| `LoginRequestSchema`        | `LoginRequest`        | —                                                                             |
| `RegisterRequestSchema`     | `RegisterRequest`     | —                                                                             |
| `RegisterResponseSchema`    | `RegisterResponse`    | `→ { userId, workspaceId }`                                                   |
| `TokenResponseSchema`       | `TokenResponse`       | `→ { accessToken, expiresAt }` (BFF-side; refresh token stays server-side)    |
| `HTTPValidationErrorSchema` | `HTTPValidationError` | `detail[] → AppError.fields` (`loc` tail → field name)                        |
| `AccessTokenClaims`         | JWT payload           | `decodeAccessToken → { userId, workspaceId, exp }` (unverified, display-only) |

> **AppError normalization:** `401 → auth`, `403 → forbidden`, `404 → not_found`, `422 → validation` (+ `fields`), `429 → rate_limit` (+ `retryAfter`), `5xx → server`, transport error → `network`, Zod failure → `contract`. Components branch on `kind`, never on `status`.

---

## Routing / App layer

| Route                  | Group         | Guard                                       | Notes                                       |
| ---------------------- | ------------- | ------------------------------------------- | ------------------------------------------- |
| `/login`               | `(auth)`      | redirect → `/dashboard` if cookie present   | `LoginForm`, honors `?next`                 |
| `/register`            | `(auth)`      | redirect → `/dashboard` if cookie present   | `RegisterForm`                              |
| `/dashboard`           | `(app)`       | middleware presence + server layout refresh | placeholder landing (Phase 4)               |
| `/api/session/login`   | route handler | `Origin` check                              | sets httpOnly `hf_rt`, returns access token |
| `/api/session/refresh` | route handler | `Origin` check                              | reads cookie → backend → rotates cookie     |
| `/api/session/logout`  | route handler | `Origin` check                              | backend revoke → clears cookie              |
| `(marketing)/*`        | `(marketing)` | none (public)                               | shell-free; pages → Phase 5                 |

> The `(app)/layout.tsx` is the **composition root**: it server-reads `hf_rt`, and mounts `SessionProvider → WorkspaceProvider → QueryClientProvider → AppShell`. Providers exist only inside `(app)`; marketing pages pay for none of them.

---

## Accessibility & security — notes

- **Focus management:** on route change move focus to `<main>`; the command palette and dropdowns trap focus (Radix) and restore it to the trigger on close; a visible skip-to-content link.
- **Keyboard:** ⌘K / Ctrl-K opens the palette from anywhere; Esc closes overlays; the sidebar collapse toggle and every nav item are tab-reachable; 44px targets; one visible focus ring (accent violet).
- **Forms:** each `Field` links label + input + error via `aria-describedby` / `aria-invalid`; the form-level banner is `role="alert"`; submit disabled while pending, not hidden.
- **Token storage:** access token in memory, refresh token httpOnly+Secure+`SameSite=Lax` (see the storage table). Never log tokens; scrub them from error reports.
- **XSS / CSP:** middleware emits a nonce-based `Content-Security-Policy` (`script-src 'self' 'nonce-…'`, no `unsafe-inline`); no `dangerouslySetInnerHTML` on backend data; Zod is the last gate before render.
- **CSRF:** BFF session routes assert `Origin`/`Sec-Fetch-Site` and rely on `SameSite`; data routes use bearer headers (not cookies) and are CSRF-immune.
- **Open redirect:** `next` must match `^/(?!/)` (same-origin relative) before any redirect.
- **prefers-reduced-motion:** the palette/overlay transitions collapse to instant.

---

## In-depth clarifications — design decisions

### A) Why a BFF for session ops, not direct browser → backend

`/auth/refresh` requires the refresh token **in the request body**, but the token lives in an httpOnly cookie the browser can't read — a contradiction unless a server sits in the middle. The Next route handler reads the cookie, forwards it, rotates it, and returns only the access token. The alternative — proxying _all_ API traffic through Next — was rejected for Phase 2: it doubles latency for every data call and complicates the WebSocket path (Phase 4). So only the three credential-bearing session routes are BFF'd; data calls go direct with the in-memory bearer (a backend CORS allow-origin config is the one dependency this puts on the backend).

### B) Why in-memory access + cookie refresh, not "everything in cookies"

Putting the access token in a cookie too would make every data call cookie-authenticated and thus CSRF-exposed, forcing CSRF tokens on every mutation. Keeping the access token in a bearer header sidesteps CSRF for the bulk of traffic; only the three session routes need `Origin` checks. The cost — the access token vanishes on reload — is exactly what the boot silent-refresh solves.

### C) The rotation race, concretely

Tab loads, three queries fire, all carry a stale access token, all get `401` within milliseconds. Without a mutex, all three call refresh; the first rotates the cookie, the next two present the now-dead token → `401` → the app logs the user out mid-session. The single-flight promise means the first 401 starts the refresh and the other two `await` the same promise, then all three retry once against the fresh token. This is the single most important correctness detail in the phase.

### D) Why middleware doesn't verify the token

Middleware runs at the edge on _every_ request including static assets. A backend call there taxes every navigation and couples the edge to backend availability. Presence-only gating is a UX optimization (skip the dashboard flash for the obviously-logged-out); it is deliberately **not** a security boundary — the server layout's refresh and the API's own `401`s are. Treating middleware as authorization would be a classic "trusting the client" mistake.

### E) Why the workspace switcher is a scaffold

The contract exposes no way to _list_ a user's workspaces — only the `workspace_id` embedded in the JWT. So Phase 2 reads that one claim and renders a switcher with a single, current workspace and a disabled "add" affordance. Building a real multi-workspace switcher now would mean inventing endpoints the backend doesn't have; it lands in Phase 6 alongside members/invitations. Decoding the JWT client-side is display-only and explicitly **unverified** — authorization always rests with the backend.

---

## Folder structure (Phase 2 additions)

```
app/
  (auth)/
    login/page.tsx                ★ LoginForm screen
    register/page.tsx             ★ RegisterForm screen
  (app)/
    layout.tsx                    ★ composition root (providers + AppShell)
    loading.tsx  error.tsx        ★ route-level async states
    dashboard/page.tsx            ★ placeholder landing (Phase 4 fills it)
  (marketing)/layout.tsx          ★ public root layout (pages → Phase 5)
  api/session/
    login/route.ts                ★ BFF: sets httpOnly refresh cookie
    refresh/route.ts              ★ BFF: rotates cookie, returns access token
    logout/route.ts               ★ BFF: revoke + clear cookie
  providers.tsx                   (extend the Phase 1 bare version)
middleware.ts                     ★ presence gate + CSP nonce + redirects
components/
  shell/                          ★ AppShell, TopBar, Sidebar, UserMenu, WorkspaceSwitcher
  command/                        ★ CommandPalette
  feedback/                       ★ EmptyState, ErrorState, SkeletonBlock, Toaster mount
features/auth/
  components/                     ★ AuthCard, LoginForm, RegisterForm
  hooks/                          ★ useLogin, useRegister, useLogout, useSession helpers
  session-provider.tsx            ★ SessionProvider
  workspace-provider.tsx          ★ WorkspaceProvider
lib/api/
  schema.d.ts                     (regenerated from openapi.json)
  fetcher.ts                      ★ typed fetch + 401/429 policy + Zod
  errors.ts                       ★ AppError union + normalizeError
  auth-refresh.ts                 ★ single-flight refresh (getFreshAccessToken)
  schemas/auth.ts                 ★ Zod mirrors of the auth components
  client-config.ts                ★ base url, timeouts, Origin guard
lib/domain/
  session.ts                      ★ Session VM + decodeAccessToken
  mappers.ts                      ★ DTO → view-model (anti-corruption)
```

---

## Testing plan

### Unit (Vitest + Testing Library, fakes/MSW)

- `normalizeError`: `401/403/404/429/422/500`/transport/Zod-fail each map to the right `AppError.kind`; a `422 HTTPValidationError` with `loc=["body","email"]` produces `fields.email`.
- `decodeAccessToken`: extracts `workspace_id`/`sub`/`exp`; tolerates a malformed JWT (→ `null`, not a throw).
- Refresh mutex: fire 5 `getFreshAccessToken()` calls against a slow fake → exactly **one** refresh request; all resolve to the same token.
- `LoginForm` / `RegisterForm`: empty submit shows Zod messages; a passed `AppError('validation')` renders field errors; an `AppError('auth')` renders the banner; submit is disabled while `pending`.
- `WorkspaceSwitcher` renders the single claim-derived workspace and disables "add".

### E2E / Integration (Playwright, axe)

- **Register → dashboard:** fill register, assert redirect to `/dashboard`, assert the email shows in the user menu (register→login chain worked).
- **Session persists:** log in, reload → still authenticated (boot silent-refresh rehydrated the token), no login flash.
- **Reactive refresh:** with MSW, force the first data call `401` then a valid refresh → the call succeeds after one retry; force refresh `401` → redirected to `/login`.
- **429:** MSW returns `429 Retry-After: 1` for a GET → the query retries after the delay and succeeds; a `POST /events/send` 429 does **not** silently retry (toast shown).
- **Guarding:** deep-link to `/dashboard` logged out → `/login?next=/dashboard` → after login, land back on `/dashboard`; logged-in visit to `/login` → `/dashboard`.
- **Logout:** clears the in-memory token and the cookie; a subsequent `/dashboard` visit redirects to `/login`.
- **axe:** login, register, shell, and the open command palette report no violations; keyboard-only: ⌘K opens, Esc closes, focus returns to trigger.

---

## Dependencies

| Package                                            | Status                            | Action                                          |
| -------------------------------------------------- | --------------------------------- | ----------------------------------------------- |
| `@tanstack/react-query`                            | ✔ present (Phase 1 bare provider) | Configure 429-aware defaults                    |
| `zod`                                              | ✔ present (Phase 1 tooling)       | Author the auth schemas                         |
| `openapi-typescript`                               | ✔ present (codegen script)        | Re-run against current `openapi.json`           |
| `@radix-ui/react-*` (dialog, dropdown-menu, toast) | ✔ present (primitives)            | Compose into shell + palette                    |
| `cmdk`                                             | ➕ **add this phase**             | The command-palette filter/list                 |
| `jose` _(or a tiny base64url decode)_              | ➕ **add this phase**             | Decode JWT claims client-side (no verification) |
| `msw`                                              | ✔ present (test harness)          | Add `/auth/*` + BFF handlers                    |
| `@playwright/test`, `@axe-core/playwright`         | ✔ present                         | New e2e + a11y specs                            |

> Net new runtime deps this phase: **`cmdk`** and a JWT-claim decoder (`jose`, or hand-rolled). Everything else is configuration on top of Phase 1.

---

## Out of scope (don't add these now)

- Endpoint / delivery data screens and their queries → **Phase 3**.
- WebSocket auth + the live "wire" feed, analytics, replay, alert rules → **Phase 4**.
- The marketing landing page, hero, command strip, MDX docs, SDK pages → **Phase 5**.
- Real multi-workspace membership, invitations, RBAC-gated nav, audit viewer → **Phase 6**. (The switcher stays a scaffold until then.)
- API-key management UI → **Phase 6** (or Phase 3 settings, per the contract's `/api-keys`), not now.
- Full API-traffic proxy through Next, SSR data prefetch, and streaming → deferred; Phase 2 BFFs only the three session routes.
- Password reset / email verification / OAuth → not in the backend contract; out of scope until the backend ships them.

---

## Recommended implementation order

1. **Regenerate `schema.d.ts`** and write the auth Zod schemas + `AppError`/`normalizeError`.
2. **The fetcher** — bearer injection, Zod parse, `AppError` throwing (no refresh yet).
3. **BFF session routes** + the httpOnly cookie mechanics (login/refresh/logout).
4. **The refresh mutex** and wire `401 → refresh → retry once` + the 429 policy into the fetcher.
5. **`SessionProvider`** — boot silent-refresh, proactive timer, `status`; then `WorkspaceProvider`.
6. **Auth mutations** (`useLogin`/`useRegister`/`useLogout`) and the **auth screens**.
7. **`middleware.ts`** + the `(auth)`/`(app)`/`(marketing)` route groups and the `(app)` composition root.
8. **The app shell** — TopBar, Sidebar, UserMenu, WorkspaceSwitcher, toasts, async states.
9. **Command palette** scaffold + registry.
10. **Tests** — unit alongside each step; MSW integration for the refresh/429 paths; Playwright + axe at the end.

---

## What we learn

- The BFF token-handler pattern: splitting a short-lived in-memory access token from an httpOnly, rotating refresh token, and why that split is the strongest practical answer to XSS + CSRF together.
- Silent refresh mechanics: proactive (timer on `expires_in`) vs reactive (401), and the single-flight mutex that makes refresh-token rotation safe under concurrency.
- Zod as the frontend's runtime contract (the Pydantic analog) and a discriminated-union `AppError` as the one error shape the whole UI branches on.
- Next.js route groups, `middleware.ts` as a cheap (non-authoritative) gate, and the `(app)` layout as a per-request composition root.
- Enforcing the dependency rule for real: components render, hooks conduct, only the adapter speaks HTTP — with TanStack Query as the single server-state owner.
- Reading identity from JWT claims (display-only, unverified) when the contract offers no `/me`, and scaffolding UI (the workspace switcher) against endpoints that don't exist yet. _(Both premises expired: `GET /api/v1/auth/me` exists now — see_ What `GET /api/v1/auth/me` changed _in the implementation notes.)_

---

## Implementation notes — where the code diverged

Every item below is a place the shipped code does something other than what this document specified. In each case the reason is recorded here; where the plan was factually wrong about the backend, the reasoning above it should be read through these corrections.

### The contract says otherwise — three corrections to the plan's premises

| #   | The plan said                                                                                                                            | The backend actually does                                                                                                                                                                                                                                                                                                                                                                                            | What the code does instead                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Decode `workspace_id` and `sub` from the access token's claims (decision #11, the `AccessTokenClaims` row, the `decodeAccessToken` test) | The access JWT carries exactly `sub`, `jti`, `type`, `iat`, `exp` — [`jwt_token_service.py`](../../src/infrastructure/security/jwt_token_service.py) mints nothing else. There is **no `workspace_id` claim and no email**. Workspace resolution happens server-side from the caller's single membership, or from an `X-Workspace-Id` header ([`dependencies/auth.py`](../../src/presentation/dependencies/auth.py)) | `decodeAccessToken` reads the real claim set — `userId` and `expiresAt` still come from there and from nowhere else. Identity does not. **Superseded:** the phase originally had the BFF carry the email the user typed and the workspace id `RegisterResponse` happened to mention forward in a display-only `hf_sess` cookie, because those were the only two sources the contract offered; the dashboard printed "not known for this session" and meant it. `GET /api/v1/auth/me` now returns the email, `is_active`, the timestamps and **every** membership with its real name, so `Session.email` and the workspace list are a TanStack query against a BFF proxy of it. See _What `/me` changed_ below |
| 2   | `422` bodies are `HTTPValidationError` — a `detail[]` array of `loc`/`msg` pairs — and `detail[].loc` tail maps onto a field             | `openapi.json` declares that shape, but the app's own handlers emit the uniform `{detail: string, code: string}` envelope for _everything_, joining the list into one string (`"body.email: …; body.password: …"`), and domain rules (`WeakPasswordError`) carry no `loc` at all                                                                                                                                     | `normalizeError` reads all three shapes: the declared array, the joined string, and the code-only domain form (a `FIELD_BY_CODE` map, because the field is implied by the exception class). A prose `detail` containing a colon is explicitly _not_ parsed into a field — a bug found and fixed while writing the tests                                                                                                                                                                                                                                                                                                                                                                                       |
| 3   | `AppError` has eight kinds                                                                                                               | Registering a duplicate email is `409 UserAlreadyExistsError`; a multi-workspace caller with no header is `400`                                                                                                                                                                                                                                                                                                      | Two kinds added: `conflict` and `unknown`. Folding a 409 into `server` would tell a user to try again later about something retrying cannot fix, and a 4xx is never reported as "the service is broken"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

### Structure and mechanism

| #   | The plan said                                                                               | The code does                                                                                                                                                                                               | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 4   | One cookie: `hf_rt`, httpOnly, `Path=/api/session`, and `middleware.ts` checks its presence | Two cookies. `hf_rt` (httpOnly, `Path=/api/session`) holds the refresh token; `hf_sess` (httpOnly, `Path=/`) holds a single meaningless byte and **no credential**                                          | The two requirements contradict each other: a cookie scoped to `/api/session` is never sent with a request for `/dashboard`, so the gate could not have seen it. Splitting them keeps the credential off every page navigation and static asset _and_ gives the gate something at `/` — and the thing at `/` is worthless if stolen. The split stands; what changed is the payload. `hf_sess` carried a base64 `{email, workspaceId}` for as long as there was nothing to ask, with an encoder written so a `;` in an address could not rewrite the cookie's own attributes. With `/me` answering both questions the cookie is a presence marker and nothing else — the gate reads exactly what it always used, and a user's address no longer travels with every request to this origin                                                                                                                                                                                                                                       |
| 5   | `middleware.ts`                                                                             | `proxy.ts` (extended, not replaced)                                                                                                                                                                         | Next 16 renamed the convention and warns on the old one; Phase 1 already moved to it (faza1 divergence #3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 6   | `useRegister()` chains a client-side login after register                                   | `POST /api/session/register` chains it server-side                                                                                                                                                          | The password crosses the network once instead of twice, and there is no window in which the account exists but the browser holds nothing. The user-visible acceptance criterion — one submit, land on the dashboard — is unchanged, and that is what the e2e spec asserts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 7   | `LoginForm`/`RegisterForm` take `error?: AppError`                                          | They take `errorMessage: string \| null` and `fieldErrors: Record<string, string>`                                                                                                                          | The dependency rule this document insists on forbids `components/**` and `features/*/components/**` from importing `lib/api` — so no component may _name_ `AppError`. The hook unpacks it; the component renders strings. The lint rule and the prop table could not both be satisfied                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 8   | `components/command/command-palette.tsx` (folder structure)                                 | `components/ui/command-palette.tsx`                                                                                                                                                                         | Same rule, again: the palette host is a feature component, and `feature-components → composite` is not an arrow in the graph. The palette imports only `Dialog`, `VisuallyHidden` and pure helpers, so it was already a leaf — it belongs in `components/ui`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 9   | `SessionProvider → WorkspaceProvider → QueryClientProvider → AppShell`                      | `QueryProvider → ToastProvider → SessionProvider → WorkspaceProvider → CommandRegistryProvider → AppShell`                                                                                                  | The auth operations are TanStack mutations, so the query client has to be above anything that might raise one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 10  | A CSP with a per-request nonce                                                              | **Two enforcing tiers.** `/login`, `/register` and the `(app)` routes get `script-src 'self' 'nonce-…' 'sha256-<theme boot script>'` with no `'unsafe-inline'`; `/` and `/lab` get `'self' 'unsafe-inline'` | A nonce forces dynamic rendering, and the console must therefore _be_ dynamic — a prerendered route ships inline flight scripts with no nonce under a header that forbids exactly them, and the page is blank. That was free while both route-group layouts read `hf_sess`; emptying the cookie left `/dashboard` with no dynamic input, `next build` prerendered it, and the strict tier broke on the one route it exists to protect. `app/(app)/layout.tsx` now says `export const dynamic = "force-dynamic"` and `proxy.ts` records the constraint. `/login` and `/register` satisfy it on their own (they read `?next=`). The marketing landing is statically rendered and must stay that way (`next build` confirms `/` and `/lab` are still `○ Static`). The public tier is labelled in `proxy.ts` as honestly weaker rather than dressed up. Report-Only was rejected in writing: Next reads the _enforcing_ header to mint its nonce, so a report-only policy would report violations the real one would never produce |
| 11  | A single authenticated `(app)` group                                                        | `(app)` alongside the Phase 1 `(console)` group                                                                                                                                                             | `/lab` is a public development surface the axe sweep points at; moving it under the gate would have put the primitives lab behind a login                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 12  | _(Phase 1 said `features/_mock` is deleted in Phase 2)_                                     | Kept                                                                                                                                                                                                        | Phase 2 ships no data screens, so deleting it would remove the only end-to-end proof of the C→B→A pipeline and the e2e spec that covers it, and replace them with nothing. Phase 3's real deliveries slice is the replacement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 13  | —                                                                                           | `eslint.config.mjs` gained a `feature-toast` element                                                                                                                                                        | "Tell the user this failed" is a cross-cutting port that no slice owns, and the general rule — a feature may only reach into its own slice — made the toast API reachable from `app/**` and nowhere else. That was a side-effect of toasts living in a directory shaped like a feature, not a boundary anyone drew                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 14  | —                                                                                           | `instrumentation.ts` + `HF_MOCK_API=1` mount the mock backend **inside the Next server**                                                                                                                    | The BFF's server-to-server leg is invisible to both the in-browser MSW worker and Playwright's `page.route`. Without this there is no way to exercise login end-to-end without a running Python backend — `npm run dev:mock` and the e2e suite both depend on it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 15  | —                                                                                           | The BFF forwards `X-Forwarded-For` **only** when `TRUST_PROXY_HEADERS=1`, and then only the rightmost entry                                                                                                 | The backend rate-limits login and register **per client IP**, and every one of those calls now arrives from the Next process — so with nothing forwarded, all users share one bucket, which is a _stricter_ limit and the safe direction to be wrong in. Forwarding the incoming header unconditionally is the unsafe direction and was the first version of this code: a client that reaches Next directly sets `X-Forwarded-For` to whatever it likes, so combined with the `--proxy-headers` configuration the backend needs in order to honour it, an attacker picks a fresh bucket per attempt and the rate limiter becomes worse than absent. Opt-in, rightmost entry only (the one hop a conforming proxy vouches for)                                                                                                                                                                                                                                                                                                  |
| 16  | `lib/domain/mappers.ts` gains `TokenResponse → { accessToken, expiresAt }` and `RegisterResponse → { userId, workspaceId }`               | Neither is in that file. The token mapping is `applySessionGrant` in `lib/api/auth-refresh.ts`; the register mapping is gone entirely                                                                       | The dependency rule decides the first: `lib/api` may not import `lib/domain`, and this DTO is parsed on its way to a **cookie** rather than to a view-model — the browser never sees a `TokenResponse`, which is the whole point of the BFF. The second was only ever needed because `RegisterResponse` was the one place in the contract that named a workspace; `GET /me` names all of them, so the mapping and the cookie field it fed left together. The rule the line exists to enforce — no SDK type above `lib/domain` — is unaffected and lint-checked                                                                                                                                                                                                                                                                                                                            |

### What `GET /api/v1/auth/me` changed

The endpoint landed after this phase shipped, and it retired the three workarounds the corrections above were built around. The record of _why_ they existed is kept in those rows; this is what replaced them.

| Was                                                                                                                                          | Is                                                                                                                                                                                                          | Why it could not have been this before                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The email in the response body of `/api/session/{login,register,refresh}`, echoed back from what the user typed, and in the `hf_sess` cookie | `Session.email` comes from a TanStack query keyed `["session", "me"]`. The grant is `{accessToken, expiresIn}` and nothing more                                                                             | Nothing in the contract could be _asked_ who a token belonged to. Echoing the credential back was the only way to label a user menu, and it labelled it with an unverified string the client had supplied itself |
| One workspace id at most, known only after registering, `null` after every plain sign-in                                                     | Every membership, with the name the user chose, sorted `joined_at`-then-name by the backend. `Session.workspaceId` is the first of them — the _default_, not the selection                                  | `workspace_name` was write-only: it went out with a registration and no endpoint read it back. `WorkspaceSummary.label` was called `label` for exactly that reason, and is `name` now                            |
| `WorkspaceProvider` synthesised a one-item list labelled `Workspace ${id.slice(0, 8)}`, and its `hf_ws` cookie was write-only dead state     | The list is the session's; the provider owns only the _selection_, persists it in `localStorage` through `usePersistedPreference`, validates it against the real membership list, and re-scopes the adapter | There was nothing to switch between, so there was nothing for a selection to do                                                                                                                                  |

Three things about the shape of the replacement are worth naming, because none of them is the obvious choice.

**It goes through the BFF, and it has to.** `next.config.ts` declares no rewrites, so the browser has no route to the Python API at all — the relative `/api/v1/deliveries` call in `/lab` resolves only because MSW intercepts it, and would 404 in a real deployment. `GET /api/session/me` forwards the caller's `Authorization` header to the backend. It is the first session route that exists for _reach_ rather than for secrecy: the other four are there because the refresh token must stay on the server, this one because there is no other way out of the browser. `callBackend` was POST-only and now takes a method.

**That route deliberately carries no CSRF guard.** Two independent reasons, both in the code: browsers do not reliably send `Origin` on a same-origin GET, so the existing guard would reject legitimate requests; and the route reads no cookie, so there is no ambient authority for a cross-site page to ride — its only credential is a bearer that same-origin JavaScript reads out of its own memory. The second reason is the load-bearing one and it is asserted as a test, so the day this route starts reading a cookie the argument fails out loud rather than quietly.

**The query runs through `apiRequest`, not `apiFetch`.** That is what gives it the `401 → refresh → retry once` handshake, and a cold tab depends on it: the access token died with the previous document, so the first attempt has no bearer, the fetcher refreshes, and the retry is what answers. `SessionProvider` gates the query on holding a token — ungated it would fire a refresh at the BFF on every visit to `/login` and read the 401 as a failed identity load.

The dashboard's identity panel moved from the server page into a client component as a direct consequence: its inputs used to be a cookie, which is the one credential a server render is handed, and are now a bearer-authenticated query, which is the one it is not. The page itself has nothing left to await.

Selecting a workspace now reaches the wire. `lib/api/active-workspace.ts` holds the selection the way `access-token.ts` holds the token, and for the same reason — the fetcher is not a React component, and a header threaded through every call site is a header some call site forgets. `apiRequest`'s existing `workspaceId` option defaults to it, and an explicit `null` opts out; `useMe` is the one caller that does, because `/me` is what a client reads _before_ it can choose a workspace. A switch also invalidates every cached query except the `session` namespace, since everything else was read under the previous `X-Workspace-Id`.

### Two bugs the tests found, worth remembering

- **The CSRF guard rejected every genuine sign-in under `next start`.** `expectedOrigin` derived the app's own origin from `new URL(request.url)` — but Next does not reconstruct that URL from the request: under `next start` it reads `http://localhost:<port>` whatever host the browser actually addressed. Every request from `127.0.0.1`, a LAN address or a real hostname carried a perfectly correct `Origin` that was compared against `localhost` and declared cross-origin. `next dev` on `localhost` hid it completely; the e2e suite runs at `127.0.0.1` and is what caught it. The fix prefers the `Host` header (which a browser sets itself and no cross-origin page can override), with `X-Forwarded-Proto` for the scheme.
- **`a { text-decoration: none }` failed WCAG 1.4.1.** Prose links were distinguished from surrounding text by colour alone at 1.38:1 where the rule wants 3:1 — the axe sweep flagged it on `/register`'s alt-action line. Now `a:not([class])` carries an underline; every other anchor in the app has a class and its own non-colour affordance.

### What an adversarial review changed

The phase was reviewed by five independent lenses (security, refresh concurrency, spec conformance, accessibility, test integrity), and every finding was put to three refuters before it counted. Fourteen survived. The ones that changed the design:

| Finding                                                              | The defect                                                                                                                                                                                                                                                                                                                                                                                                                                                              | The fix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **The mutex was per-document** — found independently by three lenses | `inFlight` is module scope, which is per _document_. Two tabs booting together (a restored window, a duplicated tab) both find no access token, both refresh, and both send the **same** `hf_rt` because neither `Set-Cookie` has landed. The backend reads the second as a replayed token — its definition of theft — and `revoke_all_for_user` signs the user out **on every device**. Decision #5's "rotation never races" held inside one document and nowhere else | `getFreshAccessToken` now runs the exchange inside `navigator.locks.request("hf.session.refresh", …)`, the browser's own origin-scoped mutex. The waiting document still refreshes — it needs its own access token — but it runs _after_ the first, by which time the cookie jar holds the rotated token and its exchange is a legitimate second rotation. Falls back to the per-document promise where the Lock Manager does not exist (jsdom, non-secure contexts)                                                                                                                                                                                                                                                                                                       |
| **A failed logout reported success**                                 | `signOut` swallowed a rejected `sessionLogout()` and cleared only in-memory state — but both cookies are `httpOnly`, so a request that never arrived cleared _nothing_. The user was navigated to `/login` while a live seven-day refresh token sat in the browser, and the next page load silently restored the session. On a shared machine, to the person who asked to sign out                                                                                      | The rejection propagates. The session is left intact (it genuinely still exists), `useLogout` raises a toast instead of navigating, and the comment that claimed the local clear "actually achieves" a logout is gone. This is also what finally gives `useErrorToast` its first production consumer                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **`X-Forwarded-For` was forwarded blind**                            | The BFF passed the caller's own header through verbatim. Under the `--proxy-headers` backend configuration divergence #15 prescribes, an attacker talking directly to Next picks a fresh rate-limit bucket per request — unbounded password brute-forcing against a limiter that _looks_ present                                                                                                                                                                        | Opt-in behind `TRUST_PROXY_HEADERS=1`, and then only the rightmost entry of the chain — the one hop a conforming proxy vouches for. The default (forward nothing) makes the limit stricter, which is the safe direction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **`Secure` ignored `APP_ORIGIN`**                                    | `isSecureRequest` read `X-Forwarded-Proto` and `request.url`, both of which say `http` in exactly the deployment `APP_ORIGIN` exists for. The one configuration the variable was introduced to fix was the one that wrote the refresh token into a cookie a plaintext request would carry                                                                                                                                                                               | `APP_ORIGIN` is consulted first, exactly as `expectedOrigin` already did for the CSRF check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **A transient refresh failure locked the user out**                  | A boot refresh that failed for a _non-auth_ reason (API restarting, 502, timeout) still resolved `status` to `anonymous`. The shell redirected to `/login`; the gate, reading the still-present hint cookie, redirected straight back. A console rendered for nobody, unrecoverable without a manual reload — and `proxy.ts` explicitly claimed this loop could not happen                                                                                              | `SessionStatus` gained a fourth state, `unavailable`, and the context a `retry()`. The shell keeps its chrome and renders `ErrorState` with a retry button, because the session is not over — the app just could not check it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **A 5xx from our own BFF lost its sentence**                         | `normalizeError` replaced every 5xx detail with the generic "the service is having trouble", which turned "your account was created, but signing in failed — try logging in" into advice to retry the register form, straight into a 409 on the user's own new account                                                                                                                                                                                                  | A small allow-list of BFF-authored codes keeps its detail. The backend's own opaque 500 still gets the generic sentence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **The console had no narrow-viewport layout**                        | `Sidebar` is a hard 236px column at every width, so on a 375px phone `<main>` was left ~139px — the dashboard prose rendered about five characters per line. The top bar had `sm:` breakpoints, so narrow viewports had been considered for the chrome and not for the shell holding it                                                                                                                                                                                 | Below `md` the sidebar presents as the icon-only rail it already knows how to be, in CSS rather than state: a JS breakpoint read during render is a hydration mismatch, and `usePersistedPreference` owns the user's _choice_ — a viewport is not a choice. Labels go `sr-only`, not `hidden`, so the nav keeps its accessible names. Fixing the rail then exposed the same fault one row up — with four slots and 375px the top bar drew the workspace label and the search trigger on top of each other — so below `md` the switcher is dropped (it is the only scaffold of the four, and the dashboard prints the same id) and the search trigger goes icon-only, its label `sr-only` so the button keeps a name. Both were caught in a browser at 375px, not by a test |
| **The workspace switcher trapped the keyboard**                      | With zero workspaces — the state after _any_ plain sign-in, because the contract only names a workspace at register time — every item in the menu was Radix-`disabled`, and Radix filters disabled items out of its focus candidates. Opening the menu with the keyboard focused nothing and the arrows did nothing. The comment on that line claimed `disabled` was what avoided exactly this                                                                          | The scaffold items are `aria-disabled` rather than `disabled`: announced as unavailable, still focusable, and their `onSelect` is cancelled so a press neither runs anything nor closes the menu. Its test — which was named for a guarantee it never checked — now opens the menu from the keyboard and walks it                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

### Gaps worth naming

- **The reactive-refresh and 429 rows of the e2e plan are covered now, bar one clause** — this was a gap, and what closed it was `GET /me`. The entry used to read that both rows "need a data call to force a 401 or a 429 against, and Phase 2 ships none", which was true for as long as identity came out of a cookie: the only browser-visible traffic was the four BFF session routes, and none of them goes through `apiRequest`, which is the module that owns both policies. `GET /api/session/me` is that missing call — authenticated, issued by the browser, and routed through `apiRequest` for precisely the reasons _What `GET /api/v1/auth/me` changed_ gives. `tests/e2e/fetch-policy.spec.ts` is what it made possible, and it is the only place either policy is observed in composition: under Vitest the query layer's retries are switched off by `RETRY_DISABLED`, the fetcher is called directly rather than by TanStack, and there is no cookie jar, no BFF and no gate.

  Four specs, each failing the _first_ `/me` of a cold reload through a held `page.route` interception — held, because the fault must not land until the boot refresh is out of the way and (in the second spec) the refresh cookie has been deleted. A reload rather than the sign-in flow, because signing in fires `/me` from the `(auth)` provider stack and then again from `(app)`'s: the two route groups are sibling layouts, so the navigation between them unmounts one and mounts the other, and TanStack aborts the first fetch as its last observer goes away. One tree means one call, which is the difference between counting requests and guessing at them.

  - **401 → refresh → retry.** The retry carries a usable token (the address appears in the user menu, and it exists nowhere in that browser except in the answer to `/me`), the call is made exactly twice, the refresh happens **exactly once** — a refresh per attempt is a storm against a rotating cookie, which the backend reads as theft — and nobody is sent to the login screen on the way.
  - **A refused refresh.** The refresh cookie is deleted from the browser rather than the 401 being faked at the interception boundary, and that is the whole spec: the real route answers `no_session` _and clears the hint cookie the gate reads_. A synthetic 401 would leave the hint in place and the test would be asserting the absence of the `/login → /dashboard → /login` loop after removing its cause. The assertions are the landing on `/login?next=%2Fdashboard`, the cleared hint, and no navigation back — watched over a window, because a bounce is a redirect that happens and un-happens between two assertions.
  - **429 on a GET.** Replayed once, and no sooner than the `Retry-After` the server sent — a floor rather than an approximation, since `setTimeout` never fires early. It does not say _which_ layer replayed: `apiRequest` does it inside one attempt, and if it did not, the query client's `retryDelay` reads the same header off the same `AppError` and replays the attempt. That is the design ("the two compose"), it is invisible from a browser, and disabling either one alone leaves the spec passing.
  - **429 on a POST**, and here the plan row is covered by substitution rather than as written. The row names `POST /events/send`; there is no such call site before Phase 4, so it is covered through the logout mutation — the console's only mutation wired to a toast. Exactly one request is sent and the toast names the action ("Could not sign out") with the wait the header asked for, and the app does not report a sign-out that did not happen.

  Three things that spec does **not** cover, because the substitution costs them. `sessionLogout` goes through `lib/api/session-client.ts` — a raw `fetch`, not `apiRequest`, since a refresh implemented in terms of the module that calls the refresh would be a cycle — so what keeps that POST from being sent twice is `mutations: { retry: false }` on the query client, and not `retryOnRateLimit` defaulting to false off a non-GET. The fetcher's own refusal to replay a POST has no browser-visible call site in Phase 2 at all and stays covered where it already is. And nothing here makes a replay _cost_ anything: a second `/events/send` is a second webhook, which is the reason the rule exists and which arrives with Phase 4's send action.

  All of which leaves `lib/api/fetcher.test.ts` exactly where it was, and it is the more thorough of the two: 401 → refresh → retry once, terminal second 401, three concurrent 401s collapsing to one refresh, `Retry-After` honoured on a GET and refused on a POST.

- **`useErrorToast` has exactly one production consumer** — the failed logout above — and that is the shape of the whole toast surface this phase. Everything else a Phase 2 screen can fail at belongs on a form, where a persistent `role="alert"` banner beats a toast that auto-dismisses, or ends in a redirect that unmounts the provider before a toast could be read. The presenter is built for Phase 3's query failures, which are the case the plan had in mind.
- **Field-key spelling is now normalised centrally** — this was a gap, and it closed before Phase 3 could widen it. A 422 about the workspace name arrives keyed `workspace_name` while the form field is `workspaceName`, and `register-form.tsx` used to look up both spellings itself. The conversion moved into `fieldFromLoc` in `lib/api/errors.ts`, which is the single point where a wire key becomes a field name — both 422 shapes, the contract's `loc` array and the joined string the backend actually emits, resolve a name through it. Two things decided the placement over the obvious alternative of re-keying `fieldsFrom`'s finished map. `FIELD_BY_CODE`'s values are names that file chose rather than anything the wire sent, and a transform running across them would silently rewrite a future entry that wanted an underscore; and converting _before_ the duplicate check is what keeps "first message wins" honest, because a body naming one field under both spellings has to collapse into one key holding the first message rather than two keys colliding in insertion order. The conversion itself is deliberately narrow: only a name matching lowercase words joined by single underscores is touched, and a leading underscore, a trailing one, a doubled one, an already-camelCase name or a shouting one is passed through byte for byte — a key nothing renders is easier to trace back to its response when it is still legible. `register-form.tsx` now reads `fieldErrors[field]` in the single-key shape `login-form.tsx` always had, and the end-to-end proof that the wire's spelling reaches the right input moved up a layer, to a `use-register` test that mounts the real hook against the real 422 body and asserts on the workspace control.
- **The sidebar's collapsed state no longer flashes expanded** — this was a gap, and the entry that recorded it understated it twice over. It said "one render", but `Sidebar` carries `motion-safe:transition-[width] motion-safe:duration-200`, so the correction _animated_: a Playwright recorder sampling the nav once per frame from document-start reads `[236, 235, 234, 230, 222, … 69, 68]` — twenty-three frames of a nav closing itself on every load, not a frame nobody sees. And the correction swaps element types between the two states (`VisuallyHidden` against a `<span>`), so it is a DOM replacement rather than a class change. The cause was as recorded: `useSyncExternalStore` must hand React `getServerSnapshot` for the hydration render, and `localStorage` cannot be read any earlier than that by anyone.

  The entry also assumed the fix would be a second inline boot script, the way the theme does it. It is not, and the theme's own reasons are why. That script exists because the **root** layout is shared with statically-rendered marketing routes, which cannot read a cookie without going dynamic — none of which is true here: `(app)` is already dynamic, for the CSP. A second script would have cost a second sha256 in the strict tier's `script-src`, would have shipped on the marketing pages that have no sidebar, and — the disqualifying one — still could not have fed React, because the server snapshot would remain the fallback whatever the script stamped. The width would have ended up in an attribute the stylesheet reads and in React state, disagreeing.

  So the width moved to a cookie, `hf_sidebar`, and `app/(app)/layout.tsx` reads it and hands it down: the server renders the right nav, the first client render agrees with it, and there is nothing left to correct. Not `httpOnly` — the server only reads it and the toggle writes it from the page — `Path=/`, `SameSite=Lax`, `Secure` derived from the request's scheme for the reason `session-cookies.ts` gives, and a year of `Max-Age` so the choice outlives the seven-day session. Two prices, both paid knowingly. It travels on every request to this origin, which is the objection that deleted `hf_ws`; the difference is that this one is read on every one of those requests. And the preference is `useState` now rather than an external store, so a second tab that collapses the nav no longer collapses this one _live_ — no browser offers a portable cookie-change event, `CookieStore` is Chromium-only, and both tabs still share the choice on their next load. A synchronised nav in the two-tab case is not worth an animated correction on every load in the common one.

  `usePersistedPreference` stays: the workspace selection and the lab's package-manager strip are still its callers, and the theme provider uses its lower-level exports. What left is the sidebar, which was the one caller it could never serve.

  The proof is `tests/e2e/sidebar.spec.ts`, and it is the recorder above: a `MutationObserver` on the nav's `class` plus a per-frame width sample, both installed before any page script. Collapsed and expanded each get a spec, because a build that ignored the cookie and hard-coded the rail would pass the collapsed one alone. It was verified by putting the bug back — the twenty-three-frame array above is what it printed. The unit suite asserts the half it can: `renderToStaticMarkup` of the shell carries `w-[68px]` and never `w-[236px]`. It cannot assert the rest, because jsdom does not hydrate.
