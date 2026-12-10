# Phase 6 — Multi-tenant & Production (Weeks 23-28)

> **Goal:** Turn the single-operator dashboard into a multi-tenant console — members and roles (RBAC-driven UI), invitations, an audit-log viewer, shown-once API-key management — and ship it hardened: full accessibility, a performance budget with Core Web Vitals, web-vitals + Sentry observability, a strict CSP, and a Vercel / static-Docker deploy gated by CI.

---

## What we're building

The final phase makes Hookforge a product a *team* can run. Until now every route assumed one operator with full authority. Phase 6 adds the people layer — who is in the workspace, what they may do, who did what — and then closes out the production checklist that a real deployment needs: a11y, performance, security headers, error/perf telemetry, and a repeatable deploy. The RBAC work is the frontend mirror of the backend's `workspace_members` + role enforcement; the golden rule is that **the UI gate is UX, the backend is the authority** — the client never becomes the security boundary.

By the end of this phase, the dashboard must:

1. render a **members list** with each member's role, and let an owner/admin **assign roles** (owner/admin/member) with the change reflected immediately across the UI's gating,
2. **gate every affordance by capability** — the check lives in a feature hook (`useCan`), never as a scattered `role === 'owner'` string test in a component,
3. run the **invitations flow** end to end — send (email + role), accept (a public `/invite/[token]` route), and revoke — with the invite token treated as a bearer credential,
4. show an **audit-log viewer** filterable by actor, action, and time range, URL-synced and cursor-paginated,
5. manage **API keys** — create (raw key shown **once**, copyable, then unrecoverable), list, and revoke,
6. present a **finalized theme system** (dark + light at full token parity, no flash) and **i18n scaffolding** (provider, `en` catalog, `Intl` formatters) ready for later locales,
7. pass a **hardening gate** — axe + keyboard + screen-reader clean, within a Core Web Vitals / bundle budget, reporting web-vitals and errors to Sentry (with secrets scrubbed), served under a strict CSP and security headers, and deployed to Vercel or a static Docker image via CI.

---

## Before you start — current state

The frontend was built up over Phases 1-5: the design system and layered skeleton (P1), the typed API client + auth/refresh + app shell (P2), endpoint and delivery surfaces (P3), the live wire + analytics + replay (P4), and the marketing/docs/SDK site (P5). Phase 6 adds **only** the multi-tenant surfaces and the production hardening on top of that base — it does not re-lay any foundation.

One contract gap matters: the current [`openapi.json`](../../openapi.json) snapshot exposes `api-keys` (`GET`/`POST`/`DELETE`) but **not** members, invitations, or audit-logs — those land with the backend's Phase 6 regeneration. So the first C-layer task is to regenerate the typed client against the updated contract; until it lands, the new features are developed against MSW handlers shaped to the agreed schema.

| State | Status | What remains for Phase 6 |
|---|---|---|
| `api-keys` contract (`ApiKeyListItem`, `ApiKeyResponse.raw_key`, `CreateApiKeyRequest`) | ✔ Present in `openapi.json` | Build the management UI; wire the shown-once reveal to `raw_key` |
| `members` / `invitations` / `audit-logs` paths | ✔ Landed with backend Phase 6 (this snapshot) | Regenerated `lib/api`; MSW mirrors the real contract incl. role gates |
| Access token role claim | ✘ Never added — the JWT carries `sub` alone; role is resolved per request from `X-Workspace-Id` | Edge role-gate dropped (see as-built deviations §1); role comes from `/me` memberships |
| Auth session + `useSession` | ✔ Delivered in Phase 2 (token, refresh, workspace context) | Extend the session with `role` + a derived `capabilities` set |
| Central 403 handling | ⏳ Generic error toast exists (P2) | Specialize 403 → "insufficient permissions" + refetch session (role may have changed) |

### Frontend that already exists (from Phase 5 — don't recreate it)

Phase 6 reuses the whole stack the earlier phases delivered. These are references, not rebuilds.

| Asset | Where | What remains for Phase 6 |
|---|---|---|
| Design-system primitives (Button, Panel, Table, StatusPill, Dialog, Select, Toast, Tabs) | `components/ui/*` (P1) | Reuse; add `RoleBadge`, `DateRangePicker`, `Can` gate on top |
| Theme tokens + `ThemeToggle` | `app/globals.css`, `components/ui/theme-toggle` (P1) | **Finalize light parity**, cookie-persist, no-flash SSR resolution |
| Typed API client + fetcher + auth-refresh | `lib/api/*` (P2) | Regenerate for the new paths; add role-claim decode helper |
| Zod edge validation + `lib/domain` mappers | `lib/domain/*` (P2-P4) | Add `Member`/`Invitation`/`AuditEntry`/`ApiKey*` schemas + mappers |
| App shell, protected-route wrapper, ⌘K palette | `app/(dashboard)/*`, `middleware.ts` (P2) | Add `/settings/*` routes; extend middleware with RBAC + CSP |
| TanStack Query client + toast error boundary | `lib/query`, `app/providers` (P2) | Add the global 403 interceptor + web-vitals reporter |
| Vitest / Testing Library / Playwright / axe harness | `vitest.config`, `e2e/*` (P1) | Add RBAC/invite/api-key/audit suites; wire Lighthouse + bundle budget into CI |

---

## Architecture decisions

The reasoning is the point — most of these are about *where* a rule lives and *who* is the authority, which is exactly what an RBAC-plus-hardening phase gets wrong when rushed.

| # | Decision | Choice | Reasoning |
|---|---|---|---|
| 1 | Where permission checks live | In feature hooks (`useCan`), never inline in components | One source of truth, refactor-safe; components stay presentational (overview.md: "hooks conduct, components render"). A scattered `role === 'owner'` is un-auditable and drifts |
| 2 | Client gate vs. authority | The UI gate is **UX only**; the backend 403 is the authority | Token claims go stale the instant a role changes elsewhere; a hidden button is not access control. Every gated mutation must still handle 403 gracefully |
| 3 | Permission model shape | **Capabilities**, not role names — `capabilities: Set<Capability>` derived from role via a mapper | Components ask "may I invite?" not "am I an owner?"; adding a role later touches one map, not fifty gates |
| 4 | Coarse edge gate | Decode `role` from the access-token claims in `middleware.ts` for `/settings/(admin)` route gating | Middleware runs on the edge with only the cookie — no session round-trip; the claim gives a cheap redirect before the fine-grained hook runs client-side |
| 5 | Invite token handling | The `/invite/[token]` token is a **bearer credential** — never logged, never sent to Sentry/analytics, stripped from any error context | A capability URL in a log or breadcrumb is a workspace-join leak; treat it like a password in transit |
| 6 | Shown-once secret lifetime | `raw_key` lives only in component state inside the reveal dialog; never written to the Query cache; scrubbed on unmount | The Query cache is persisted/inspectable and long-lived; a shown-once secret must have the shortest possible in-memory life |
| 7 | Audit & members filter state | Filters in **URL search params** (cursor-paginated), not local state | Shareable, back-button-correct, SSR-hydratable — the operator-console expectation; the server component reads them for the first page |
| 8 | Theme resolution | Cookie-driven `data-theme` resolved **server-side** in the root layout + a no-flash inline script; light is a full token set | SSR without FOUC; `prefers-color-scheme` is only the first-visit fallback. A naive client-only toggle flashes on every load |
| 9 | i18n depth | **Scaffolding only** — `next-intl` provider, an `en` catalog, `Intl` number/date formatters — full locales deferred | Lock the seams now (extraction, provider, formatting) so translation is additive later, not a cross-cutting refactor of a data-dense UI |
| 10 | Content Security Policy | Strict, **nonce-based** per request from middleware; no `unsafe-inline` for scripts | A token-holding dashboard's primary XSS mitigation; nonces are the App-Router-native way to keep `next/script` working under strict CSP |
| 11 | Error/perf telemetry | `web-vitals` → Sentry, with a `beforeSend` scrubber stripping tokens, API keys, payloads, invite tokens, emails | Observability must never become an exfiltration channel; PII/secret scrubbing is a hard requirement, not a setting |
| 12 | Deploy portability | Build once → Vercel **or** static Docker (`output: 'standalone'`); no vendor APIs in app code | Hookforge is self-hosted; the frontend must ship the same way the backend does. CI gates (typecheck/lint/unit/e2e/axe/lighthouse/bundle) block the merge, not prod |

---

## Expanded checklist

This is a plan for code that does not exist yet — every unchecked item is Phase 6 work; items marked `(delivered in Phase N — reference)` were built earlier and are only consumed here.

### A. UI / Components

- [x] `RoleBadge` — owner/admin/member pill, mapped to tokens (no raw hex), with an accessible label
- [x] `RoleSelect` — Radix Select, controlled, presentational (emits `onChange`), disabled state for the last owner
- [x] `MembersTable` — email, `RoleBadge`, joined date (tabular-nums), row actions slot; pure, no data
- [x] `InviteMemberDialog` — form UI (email + `RoleSelect`), validation display, emits `onSubmit`; focus-trapped
- [x] `InvitationsTable` — pending invites: email, role, status pill, expiry, revoke action slot
- [x] `AcceptInviteCard` — public-page UI: workspace name, inviter, offered role, Accept/Decline CTAs
- [x] `AuditLogTable` — virtualized rows; columns actor / action / target / time; mono ids, tabular-nums timestamps
- [x] `AuditFilterBar` — actor select, action select, `DateRangePicker`; presentational, emits a filter object
- [x] `AuditEntryDetail` — expandable row / drawer rendering the metadata diff (safe, escaped)
- [x] `ApiKeysTable` — name, key prefix, last-used, expires, created, status, revoke slot
- [x] `CreateApiKeyDialog` — name (1-255) + optional expiry; emits `onSubmit`
- [x] `ApiKeyRevealDialog` — shows `raw_key` **once**, copy-to-clipboard, "you won't see this again" warning, a confirm-saved gate before it can close
- [x] `Can` — gate wrapper that renders children only when a capability is granted (thin shell over `useCan`)
- [x] `PermissionDeniedState` / `ForbiddenBoundary` — the empty/denied UI for a 403 route or hidden section
- [x] `SkipLink`, one focus-ring token, 44px targets audited across every new surface
- [x] `ConfirmDialog` (delivered in Phase 3 — reference) — reused for destructive revoke actions
- [x] `DateRangePicker` — keyboard-navigable, `Intl`-formatted; new here, used by audit and analytics

### B. Features / State

- [x] `useCan(capability)` / `usePermissions()` — the **only** place role logic lives; reads capabilities from session context
- [x] `useSession` (delivered in Phase 2 — reference) — extended with `role` + a derived `capabilities` set
- [x] `features/members`: `useMembers` (query), `useUpdateMemberRole` (optimistic + rollback on 403/409), `useRemoveMember`
- [x] `features/invitations`: `useInvitations` (query), `useSendInvitation`, `useRevokeInvitation`, `useAcceptInvitation` (public)
- [x] `features/audit`: `useAuditLog` (infinite/cursor query), `useAuditFilters` (URL-synced view-model, debounced text)
- [x] `features/api-keys`: `useApiKeys` (query), `useCreateApiKey` (returns `raw_key` → handed to the reveal dialog, **not** cached), `useRevokeApiKey` (optimistic)
- [x] `features/theme`: `useTheme` (cookie-persisted; delivered in Phase 1 — reference) finalized for light parity
- [x] `features/i18n`: `useTranslations` wrapper + `useLocale` over the `next-intl` provider
- [x] `useReportWebVitals` — subscribes to `web-vitals`, forwards LCP/CLS/INP/TTFB to the Sentry reporter
- [x] Global **403 interceptor** on the Query client — surfaces a "insufficient permissions" toast and refetches the session (the role may have changed under the user)

### C. Data / API

- [x] Regenerate `lib/api` types via `openapi-typescript` against the Phase 6 contract (adds members/invitations/audit-logs; api-keys already present)
- [x] `lib/domain` types: `Role`, `Capability`, `Member`, `Invitation`, `AuditEntry`, `ApiKeySummary`, `ApiKeySecret`
- [x] Zod edge schemas: `MemberSchema`, `InvitationSchema`, `AuditEntrySchema`, `ApiKeyListItemSchema`, `ApiKeyResponseSchema`, `CreateApiKeyRequestSchema` — validated at the adapter boundary (the Pydantic analog)
- [x] Mappers (anti-corruption): `mapMember`, `mapInvitation`, `mapAuditEntry` (safe metadata-JSON parse), `mapApiKeySecret` (transient, never persisted), `roleToCapabilities` (the capability map)
- [x] API-client methods: `listMembers`, `updateMemberRole`, `removeMember`, `listInvitations`, `sendInvitation`, `revokeInvitation`, `acceptInvitation`, `listAuditLog(cursor, filters)`, `createApiKey`, `listApiKeys`, `revokeApiKey`
- [x] `decodeRoleClaim(token)` — decode (not verify) the JWT `role` claim for middleware, Zod-checked shape; verification stays the backend's job
- [x] Token/refresh transport (delivered in Phase 2 — reference) — reused; refresh in httpOnly cookie, access in memory
- [x] Sentry client + transport init with a `beforeSend` scrubber (strips tokens, api keys, invite tokens, emails, payloads)

### D. Routing / App

- [x] Routes: `/settings/members`, `/settings/audit`, `/settings/api-keys` (dashboard, admin-gated), `/invite/[token]` (public)
- [x] `middleware.ts` — extend with (a) role-based redirect for `/settings/(admin)` via `decodeRoleClaim`, (b) per-request CSP nonce, (c) security headers
- [x] Root layout — resolve theme cookie + locale, set `data-theme` and `lang`, inject the no-flash script and CSP nonce
- [x] Per-route composition root — server component fetches the first audit page (reading URL filters), hydrates the Query cache
- [x] `next.config` — `output: 'standalone'` for Docker, `headers()` fallback, image config; `instrumentation.ts` for Sentry
- [x] `metadata` — `noindex` on all `/settings/*` and `/invite/*` routes

### E. Tests

- [x] Unit: `useCan` capability matrix (owner/admin/member × each capability); `roleToCapabilities` mapper
- [x] Unit: `ApiKeyRevealDialog` scrubs `raw_key` on close and never touches the Query cache
- [x] Unit: `useAuditFilters` round-trips filter ↔ URL; `useUpdateMemberRole` rolls back on 403
- [x] Unit: Sentry `beforeSend` strips a token / api key / invite token / email from event + breadcrumbs
- [x] MSW: handlers for members/invitations/audit/api-keys including 401 and 403 branches
- [x] E2E (Playwright): invite → accept (member + admin roles) → revoke; role change re-gates the UI live
- [x] E2E: create API key → raw key shown once, copy works, gone after reload
- [x] E2E: audit filter by actor / action / time; cursor "load more"
- [x] E2E: a `member` hitting `/settings/audit` is redirected (edge gate) and a hidden admin action 403s cleanly if forced
- [x] E2E: theme toggle persists across reload with **no flash**; light + dark both axe-clean
- [x] E2E: keyboard-only traversal of members table, invite dialog, and api-key reveal; axe on every new page in both themes
- [x] CI gate: Lighthouse CWV budget + `size-limit` bundle budget block the merge

---

## Detailed flows

### RBAC gate — from edge to mutation

```
Request /settings/audit
      │
      ▼
middleware.ts  ── decodeRoleClaim(access token) ──► role = "member"?
      ├── not admin/owner → redirect /dashboard (coarse UX gate, edge)
      └── admin/owner → continue
                │
                ▼
Root layout hydrates session → capabilities = roleToCapabilities(role)
                │
                ▼
Page component renders <Can capability="audit.read"> … </Can>
      │  useCan("audit.read") reads capabilities from context
      ├── granted → render AuditLogTable
      └── denied  → render PermissionDeniedState
                │
                ▼
User triggers a gated mutation (e.g. updateMemberRole)
                │
                ▼
Backend is the authority ──► 200 (applied)  |  403 (real check)
      └── 403 → global interceptor: toast "insufficient permissions"
                + refetch session (role may have changed) → UI re-gates
```

> **Why two gates:** the edge redirect (decoded claim) is a cheap UX convenience; the client `useCan` hides affordances; **neither is security**. The backend 403 is the only real check, and the interceptor makes a stale client self-correct.

### Invitation acceptance — logged-out invitee

```mermaid
sequenceDiagram
    participant U as Invitee (browser)
    participant FE as Next.js /invite/[token]
    participant API as Backend
    U->>FE: open /invite/<token>
    FE->>API: GET /invitations/preview (token)
    API-->>FE: { workspace, inviter, role } or 410 expired
    alt not authenticated
        FE->>U: AcceptInviteCard + "sign in / register to accept"
        U->>FE: authenticate (token kept in route, never logged)
        FE->>API: POST /invitations/accept (token)
    else already authenticated
        U->>FE: click Accept
        FE->>API: POST /invitations/accept (token)
    end
    API-->>FE: 200 (member added) | 403 wrong account | 410 expired
    FE->>U: switch to workspace, redirect /dashboard
```

> **Why a preview call:** showing "You've been invited to *Acme* as **admin** by jo@acme.io" before auth reduces mis-accepts, and lets an expired/revoked token fail *before* the user authenticates. The token stays in the route segment only — it is never appended to analytics, Sentry breadcrumbs, or the referrer.

### Shown-once API key

```
CreateApiKeyDialog (name, expiry?) ── onSubmit ──► useCreateApiKey
      │
      ▼
POST /api-keys → ApiKeyResponse { id, name, raw_key }
      │  raw_key held in a useRef/useState — NOT in the Query cache
      ▼
ApiKeyRevealDialog opens: shows raw_key, [Copy], warning banner
      │  list query is invalidated separately (ApiKeyListItem has no raw_key)
      ▼
User confirms "I've saved it" ──► dialog closes ──► raw_key scrubbed from memory
      (reopening the key row can never show it again — list has no secret)
```

### Invitation lifecycle

```mermaid
stateDiagram-v2
    [*] --> pending: sendInvitation
    pending --> accepted: acceptInvitation (valid, right account)
    pending --> revoked: revokeInvitation (admin)
    pending --> expired: TTL elapsed
    accepted --> [*]
    revoked --> [*]
    expired --> [*]
```

---

## CSP & security headers (per-request)

`middleware.ts` mints a nonce per request and sets it on the CSP and on `next`'s script tags; the layout reads it for any inline script (the no-flash theme snippet included).

```
Content-Security-Policy:
  default-src 'self';
  script-src 'self' 'nonce-<per-request>';
  style-src 'self' 'nonce-<per-request>';
  img-src 'self' data:;
  connect-src 'self' <API_ORIGIN> <WS_ORIGIN> <SENTRY_INGEST>;
  font-src 'self';
  frame-ancestors 'none';
  base-uri 'self';
  form-action 'self';
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=()
X-Frame-Options: DENY
```

> **Note:** `connect-src` must include the WebSocket origin (the P4 "wire") and the Sentry ingest host, or the strict policy silently kills the live feed and telemetry. `frame-ancestors 'none'` + `X-Frame-Options: DENY` is the clickjacking pair.

---

## UI / Components layer

| Component | Props (shape) | Notes |
|---|---|---|
| `RoleBadge` | `role: Role` | Token-mapped color; `aria-label` spelled out |
| `RoleSelect` | `value, onChange, disabled?` | Radix Select; disabled when demoting the last owner |
| `MembersTable` | `members, canManage, onChangeRole, onRemove` | Presentational; actions gated by `canManage` prop, not internal role check |
| `InviteMemberDialog` | `open, onSubmit(email, role), pending, error?` | Focus-trapped, first field auto-focused |
| `InvitationsTable` | `invitations, onRevoke, canManage` | Status pill maps to lifecycle state |
| `AcceptInviteCard` | `workspace, inviter, role, onAccept, onDecline, state` | Public; handles `expired`/`wrongAccount` states |
| `AuditLogTable` | `entries, onLoadMore, hasMore` | Virtualized; row → `AuditEntryDetail` |
| `AuditFilterBar` | `value, onChange, actors, actions` | Emits `{ actor?, action?, from?, to? }` |
| `ApiKeysTable` | `keys, onRevoke, canManage` | Never renders a secret (list has none) |
| `ApiKeyRevealDialog` | `rawKey, onClose` | Copy + confirm-saved gate before close |
| `Can` | `capability, children, fallback?` | Renders `fallback` (default null) when denied |
| `PermissionDeniedState` | `title?, hint?` | Route + section variant |
| `DateRangePicker` | `value, onChange` | Keyboard-navigable, `Intl`-formatted |

## Features / State layer

| Hook | Kind | Behavior |
|---|---|---|
| `useCan(cap)` | selector | Reads `session.capabilities`; the sole permission decision point |
| `usePermissions()` | selector | Returns the capability set for advanced gating |
| `useMembers()` | query | `['members', workspaceId]` |
| `useUpdateMemberRole()` | mutation | Optimistic role swap; rollback + toast on 403/409; last-owner guard |
| `useRemoveMember()` | mutation | Optimistic remove; confirm required |
| `useInvitations()` | query | `['invitations', workspaceId]` |
| `useSendInvitation()` | mutation | Invalidates invitations on success |
| `useRevokeInvitation()` | mutation | Optimistic removal |
| `useAcceptInvitation()` | mutation | Public; token from route; switches workspace on success |
| `useAuditLog(filters)` | infinite query | Cursor pagination; key includes serialized filters |
| `useAuditFilters()` | view-model | Reads/writes URL search params, debounced |
| `useApiKeys()` | query | `ApiKeyListItem[]` — no secrets |
| `useCreateApiKey()` | mutation | Returns `raw_key` to the caller; does **not** cache it |
| `useRevokeApiKey()` | mutation | Optimistic removal |
| `useReportWebVitals()` | effect | `web-vitals` → Sentry reporter |

## Data / API layer

| Method | Contract | Zod schema | Mapper → view-model |
|---|---|---|---|
| `listMembers()` | `GET /members` | `MemberSchema[]` | `mapMember` |
| `updateMemberRole(id, role)` | `PATCH /members/{id}` | `MemberSchema` | `mapMember` |
| `removeMember(id)` | `DELETE /members/{id}` | — | — |
| `listInvitations()` | `GET /invitations` | `InvitationSchema[]` | `mapInvitation` |
| `sendInvitation(email, role)` | `POST /invitations` | `InvitationSchema` | `mapInvitation` |
| `revokeInvitation(id)` | `DELETE /invitations/{id}` | — | — |
| `acceptInvitation(token)` | `POST /invitations/accept` | `MemberSchema` | `mapMember` |
| `listAuditLog(cursor, filters)` | `GET /audit-logs` | `AuditEntrySchema[]` + cursor | `mapAuditEntry` |
| `createApiKey(input)` | `POST /api-keys` | `ApiKeyResponseSchema` | `mapApiKeySecret` (transient) |
| `listApiKeys()` | `GET /api-keys` | `ApiKeyListItemSchema[]` | `mapApiKeySummary` |
| `revokeApiKey(id)` | `DELETE /api-keys/{id}` | — | — |

> **Anti-corruption:** SDK-generated types never leak past `lib/api`. Every response is Zod-parsed at the boundary and mapped to a `lib/domain` view-model; `roleToCapabilities` is the one place a backend role becomes a set of frontend capabilities.

## Routing / App layer

| Route | Guard | Rendering |
|---|---|---|
| `/settings/members` | edge role gate (admin/owner) + `Can("members.read")` | server shell + client table |
| `/settings/audit` | edge role gate + `Can("audit.read")` | server fetches first page from URL filters |
| `/settings/api-keys` | edge role gate + `Can("apikeys.manage")` | client; reveal dialog client-only |
| `/invite/[token]` | **public**, `noindex`; token stays in the segment | preview fetch → accept |
| `middleware.ts` | `decodeRoleClaim` redirect + CSP nonce + security headers | all routes |

---

## Accessibility & security — notes

- **Focus management:** every dialog (invite, create-key, reveal-key, confirm-revoke) traps focus, returns it to the trigger on close, and auto-focuses the first field; route changes move focus to the page `<h1>`; a `SkipLink` precedes the app shell.
- **Keyboard:** the members table, audit filter bar, and date-range picker are fully operable without a mouse; the ⌘K palette (P2) gains `members`, `audit`, `api-keys` commands.
- **Screen reader:** `RoleBadge` and status pills carry text labels (color is never the only signal — required for the semantic status tokens); the audit table uses proper row/columnheader semantics; the reveal dialog announces "key shown once, copy now".
- **Contrast:** light theme is validated to WCAG AA including all semantic status colors (success/pending/retrying/failed), not just the dark set — axe runs against both.
- **CSP / XSS:** strict nonce-based CSP (no `unsafe-inline` scripts); audit metadata is rendered escaped, never via `dangerouslySetInnerHTML`.
- **Secrets in the client:** only `NEXT_PUBLIC_*` env vars reach the bundle (API base + WS + Sentry DSN); a CI check greps the build output for accidental secret leakage; `raw_key` and invite tokens never enter the Query cache, logs, or telemetry.
- **Token storage:** refresh token in an httpOnly cookie, access token in memory (P2) — reaffirmed here; the middleware decodes the access claim without trusting it as authorization.
- **Telemetry scrubbing:** Sentry `beforeSend` strips `Authorization`, cookies, `raw_key`, invite tokens, emails, and request/response payloads from events *and* breadcrumbs before send.

---

## In-depth clarifications — design decisions

### A) Why capabilities, not role checks in components

A component that writes `if (role === 'owner')` couples the view to the role taxonomy: add a `billing-admin` role and you edit every such site, and you can never *see* the full permission surface in one place. Deriving a `Set<Capability>` from the role once (`roleToCapabilities`) means components ask a stable question ("may I `members.invite`?") that survives role churn. It also makes the gate testable as a pure matrix — role × capability — independent of any rendered tree.

### B) Why the client gate is explicitly not security

Roles change server-side while a tab is open. If the UI treated a hidden button as the boundary, a demoted admin with a stale token (or anyone editing the DOM) would still hit the mutation. So the contract is: hide affordances for a clean UX, but assume every gated call can 403, handle it (toast + session refetch), and let the backend be the sole authority. This is the frontend twin of the backend's "never trust the client" rule — and the reason decision #2 exists as its own row.

### C) The stale-role race

Between the edge redirect (decoded claim), the client capability set (session fetch), and the actual mutation, a role can change. The claim can say `admin` while the DB now says `member`. We resolve this by (1) never treating claim/session as authoritative, (2) refetching the session on any 403 so the UI re-gates within one interaction, and (3) short access-token lifetimes so the claim converges. Optimistic mutations roll back on the 403, so the table never shows a change the backend rejected.

### D) Why `raw_key` never enters the Query cache

TanStack Query's cache is designed to *retain* and *share* data — the opposite of what a shown-once secret needs. If `createApiKey` wrote `raw_key` into the cache, it could persist (with cache persistence), be visible in devtools, and outlive the dialog. Instead the mutation returns the secret to the caller, the dialog holds it in local state, and it is scrubbed on close; the *list* query (which has no secret field) is invalidated separately so the new key row appears without ever carrying the secret.

### E) Why theme is resolved server-side

A client-only theme toggle reads `localStorage` after hydration, so the first paint is always the default theme — a flash on every load, jarring on a dark-first console. Storing the preference in a cookie lets the root layout read it during SSR and stamp `data-theme` before any paint; a tiny inline no-flash script (nonce-allowed under CSP) covers the `prefers-color-scheme` first-visit case. Light being a full token set (not `invert()`) is what makes AA contrast achievable in both.

### F) i18n scaffolding vs. translation

Full localization of a data-dense dashboard is a phase of its own; doing it now would gold-plate. But retrofitting i18n later is a cross-cutting refactor if the seams aren't there. So Phase 6 installs the *seams*: the provider, a single `en` message catalog, `Intl.NumberFormat`/`DateTimeFormat` for every metric and timestamp (which also fixes locale-correct number grouping for the tabular numerics), and string extraction discipline. Adding `de` later becomes a catalog file, not a code change.

---

## Folder structure (Phase 6 additions)

```
app/
  (dashboard)/settings/
    members/        page.tsx ★           members management (admin-gated)
    audit/          page.tsx ★           audit viewer (server reads URL filters)
    api-keys/       page.tsx ★           key management
  invite/[token]/   page.tsx ★           public accept route (noindex)
  middleware.ts     (extend ★)           RBAC redirect + CSP nonce + headers
  instrumentation.ts ★                   Sentry init
components/ui/
  role-badge.tsx ★  date-range-picker.tsx ★  can.tsx ★  permission-denied-state.tsx ★
features/
  members/          components/ hooks/ (useMembers, useUpdateMemberRole, useRemoveMember) ★
  invitations/      components/ hooks/ (useInvitations, useSend/Revoke/AcceptInvitation) ★
  audit/            components/ hooks/ (useAuditLog, useAuditFilters) ★
  api-keys/         components/ hooks/ (useApiKeys, useCreate/RevokeApiKey) ★
  rbac/             hooks/ (useCan, usePermissions) ★
lib/
  domain/           member.ts, invitation.ts, audit-entry.ts, api-key.ts, capability.ts ★
  api/              (regenerated client) + role-claim.ts ★
  observability/    sentry.ts ★ web-vitals.ts ★
  i18n/             provider.tsx ★ messages/en.json ★
next.config.ts      (output: 'standalone', headers) ★
.github/workflows/  ci.yml (extend ★: axe, lighthouse, size-limit gates)
Dockerfile          ★ static/standalone image
```

---

## Testing plan

### Unit (Vitest + Testing Library, fakes/MSW)

- `roleToCapabilities`: owner ⊃ admin ⊃ member; a member has no `members.invite` / `apikeys.manage` / `audit.read`.
- `useCan`: renders/ hides children across the full role × capability matrix (table-driven).
- `ApiKeyRevealDialog`: displays `raw_key`, copy calls the clipboard, and on close the value is unrecoverable; assert it never appears in the Query cache snapshot.
- `useAuditFilters`: setting `{ actor, action, from, to }` writes URL params and reading them back reconstructs the same filter; debounced text does not spam navigation.
- `useUpdateMemberRole`: optimistic update, then a mocked 403 rolls the row back and toasts.
- Sentry `beforeSend`: an event carrying an `Authorization` header, a `raw_key`, an invite token, and an email is scrubbed on all four in body + breadcrumbs.
- `mapAuditEntry`: malformed metadata JSON degrades to a safe empty object, never throws into the render.

### E2E / Integration (Playwright, axe)

- **Invite round trip:** admin sends an invite → open the `/invite/[token]` link in a fresh context → accept as a new member → the member appears in `MembersTable`; then admin revokes a second pending invite and it disappears.
- **Live re-gating:** change a member's role from admin→member and assert an admin-only action becomes hidden without a full reload.
- **Edge gate:** a `member` session navigating to `/settings/audit` is redirected; forcing the mutation returns 403 and shows the permission toast.
- **API key once:** create a key → the raw key is shown and copyable → reload → the key row exists but the secret is gone.
- **Audit filters:** filter by actor, then by action, then by a date range; "load more" advances the cursor; the URL reflects each filter (shareable).
- **Theme:** toggle to light, reload, assert no flash and `data-theme="light"` at first paint; run axe in both themes on members, audit, api-keys, and the invite page — zero violations.
- **Keyboard:** tab through the invite dialog and the api-key reveal dialog end to end; focus returns to the trigger on close.
- **Budgets (CI):** Lighthouse asserts LCP/CLS/INP within budget on the dashboard; `size-limit` fails the build if the main bundle exceeds the cap.

---

## Dependencies

| Package | Status | Action |
|---|---|---|
| `next`, `react`, `typescript`, `tailwindcss`, `@radix-ui/*`, `@tanstack/react-query`, `zod` | ✔ Present (P1-P2) | Reuse |
| `openapi-typescript` | ✔ Present (P2) | Re-run codegen against the Phase 6 contract |
| `next-intl` | ➕ Add this phase | i18n provider + `Intl` formatting scaffolding |
| `web-vitals` | ➕ Add this phase | CWV metric collection → Sentry |
| `@sentry/nextjs` | ➕ Add this phase | Error + performance monitoring, `beforeSend` scrubber |
| `@axe-core/playwright` | ✔ Present (P1 harness) | Extend to the new pages, both themes |
| `size-limit` / `@size-limit/preset-app` | ➕ Add this phase (dev) | Bundle-size CI gate |
| `@lhci/cli` (Lighthouse CI) | ➕ Add this phase (dev) | CWV / a11y CI gate |
| `@tanstack/react-virtual` | ➕ Add this phase | Virtualize the audit table |

---

## Out of scope (don't add these now)

- SSO / SAML / OIDC login → **future** (this phase does app-level RBAC, not federated identity).
- Fine-grained per-endpoint / per-resource ACLs beyond the owner/admin/member roles → **future** (the capability map is the seam for it).
- Full localization (translated non-`en` catalogs, RTL) → **future** (only the scaffolding lands now).
- Billing / usage metering / plan gating UI → **future**.
- Custom in-app dashboards / saved audit views → **future**.
- Backend RBAC enforcement, `workspace_members` tables, audit-log writes → **backend Phase 6** (the frontend consumes them).
- A self-hosted analytics backend for web-vitals beyond Sentry → **future** (Sentry performance suffices).

---

## Recommended implementation order

1. **Contract + domain** — regenerate `lib/api`, add `lib/domain` types + Zod schemas + mappers (against MSW until the backend contract lands).
2. **RBAC core** — `roleToCapabilities`, `useCan`/`usePermissions`, extend `useSession`, the `Can` component, and the global 403 interceptor. Everything else gates on this.
3. **Members** — `MembersTable` + `useMembers`/`useUpdateMemberRole`/`useRemoveMember`, the last-owner guard.
4. **Invitations** — the dialog, `useSendInvitation`/`useRevokeInvitation`, then the public `/invite/[token]` route + `useAcceptInvitation`.
5. **API keys** — table, create dialog, and the shown-once `ApiKeyRevealDialog` (the memory-hygiene piece).
6. **Audit** — filter bar + URL sync, the virtualized table, the cursor infinite query, server-side first page.
7. **Theme + i18n** — finalize light parity + cookie/no-flash; scaffold `next-intl` + `Intl` formatters.
8. **Hardening** — middleware CSP/nonce + security headers, Sentry + web-vitals with scrubbing, axe/keyboard/SR passes.
9. **Deploy + CI gates** — `standalone` build + Dockerfile / Vercel, then wire Lighthouse + `size-limit` + axe as merge blockers.

---

## As-built deviations (Phase 6 close-out)

The phase shipped complete, but the code is the source of truth and it disagrees with this plan in
places where the *real* contract or the existing architecture won. Each deviation was forced, none
was convenience:

1. **No edge role-gate / no `decodeRoleClaim`.** The backend mints no `role` claim (the access JWT
   carries `sub`, `jti`, `type`, `iat`, `exp` — nothing else), the access token never touches a
   cookie the proxy could read (in-memory by design, Phase 2), and the *selected workspace* lives in
   `localStorage` — so the edge can never know which membership's role would even apply. The gates
   that exist: hidden affordances via `useCan`/`Can` (UX), `PermissionDeniedState` on direct URLs,
   and the backend's 403 as sole authority, with the 403 recovery in `useErrorToast` refetching the
   `session` namespace so a stale role re-gates within one interaction. `/settings` stays
   presence-gated at the edge like every console route.
2. **Four roles, not three.** The contract ships `viewer < member < admin < owner`; the capability
   map covers all four (member ≡ viewer for this phase's surfaces — `apikeys.read` only).
3. **RBAC hooks live in `features/auth`, not `features/rbac`.** The ESLint boundaries rules forbid
   one slice's hooks from importing another slice's providers; the capability set is a fact about
   the session's selected membership, so auth is where it already is. Feature hooks take
   `workspaceId` as a parameter; only screens (`app/`) compose across slices.
4. **The 403 interceptor is not a Query-cache global.** The house rule "errors surface per-hook" is
   deliberate (no global `onError`); the interceptor lives in `useErrorToast` — the one funnel every
   mutation failure already passes — plus `isForbidden` on every phase-6 query hook.
5. **Audit is offset-paginated with the contract's filters.** `GET /audit-logs` offers
   `action`/`resource_type`/`since`/`until` + `limit`/`offset` — no cursor and **no actor filter**,
   so the filter bar filters by action, resource type (backend vocabulary: `invitation` /
   `workspace_member`) and date range, URL-synced and shareable. The server-rendered first page was
   dropped too: the console is a client-query app end to end (no HydrationBoundary pattern exists),
   and the audit screen follows the deliveries precedent.
6. **The virtualized audit table pairs with a side detail panel.** Fixed row heights keep
   `@tanstack/react-virtual` honest; the expandable-row design became a selected-entry detail panel
   (metadata rendered as escaped JSON, never `dangerouslySetInnerHTML`).
7. **Invitations: no preview call, no raw token in responses, no duplicate 409, no wrong-account
   403.** The contract exposes none of these: `POST /invitations` returns a token-less reference
   (the token travels by email only), accept is fully unauthenticated (`{token, password?}` —
   password required only for brand-new accounts, ignored otherwise), a redeemed row survives
   (double-accept is an idempotent 200 answering the *current* role), revoke is a hard delete, and
   "expired" is computed client-side from `expires_at`. The accept page therefore shows a generic
   card (no workspace/inviter preview) and mints no session — its success state links to `/login`.
8. **Members have no emails.** `MemberResponse` is `{workspace_id, user_id, role, created_at}`; the
   table shows short ids with a "You" marker, and the single-owner rule is a row fact (the owner can
   never be demoted/removed/assigned — 409), not a "last owner" count.
9. **Theme stays `localStorage` + the hashed boot script — no cookie.** The boot script already
   guarantees the correct theme at first paint (the e2e no-flash proof pins it), and a cookie read
   in the root layout would force the deliberately-static marketing routes dynamic. Light-token
   parity was verified token-for-token (the one single-definition token, `--focus-ring`, resolves
   through `var(--accent)` per theme).
10. **i18n is a client provider with explicit `locale`/`messages`.** `next-intl`'s server config
    (and its build plugin) exists to serve locale negotiation — a decision deferred with the second
    locale. The catalog is consumed by the new surfaces (settings nav, invite page); everything
    else keeps inline English until translation becomes a phase.
11. **`/invite/[token]` is on the strict CSP tier — public and nonce'd.** Its URL is a bearer
    capability, so it is the last place to accept `'unsafe-inline'`; only the one renderable shape
    (`/invite/<segment>`) gets the strict policy, so malformed paths still hydrate their 404.
    Sentry's ingest origin joins `connect-src` derived from the DSN.
12. **Deploy: `output: "standalone"` is env-gated (`BUILD_STANDALONE=1`).** `next start` — which the
    Playwright webServer uses — refuses standalone output; the Dockerfile sets the flag, every
    other build path keeps `next start` working, and Vercel ignores it either way. Telemetry is
    opt-in by deployment: no DSN, no init, no transport.
13. **The bundle budget is a ratchet, not the plan's guess.** `size-limit` measured 675 KB brotli
    across all client chunks (Sentry, charts, shiki included) and the budget is pinned at 700 KB so
    growth is a reviewed diff; Lighthouse asserts LCP/CLS/TBT + accessibility ≥ 0.95 on `/` and
    `/login` as merge blockers alongside the existing axe sweeps.

---


### Post-review hardening (adversarial pass, same day)

A five-dimension adversarial review over the finished diff confirmed 16 real findings, all fixed
before merge. The ones that changed observable behavior:

- **The scrubber and the CI secret-scan matched the mock's `hf_key_` prefix — production keys are
  `hf_live_` and invite tokens `hf_inv_`** (the backend's generators are the source of truth). Both
  now match all three shapes, the mock generator mints `hf_live_…` so every suite exercises the
  production shape, and `scrub.test.ts` pins it.
- **Sentry transactions bypass `beforeSend`** — `beforeSendTransaction` now runs the same scrubber
  on both init sites, closing the path where a sampled pageload trace on `/invite/[token]` carried
  the token-bearing URL.
- **`CopyButton` embedded the copied value in its `aria-label`** — a second DOM copy of a
  shown-once secret that Sentry click-breadcrumbs serialize. The accessible name is the label alone
  now; values are data, never names.
- **Workspace-switch cache invalidation moved from the click to the committed render** — the
  synchronous invalidate refetched path-scoped queries under the *old* workspace id and cached the
  wrong tenant's rows as fresh; it also never fired for implicit selection changes (revoked
  membership → fallback shift). The invalidation now keys on the committed `workspaceId`.
- **One session-recheck seam** (`useSessionRecheck`): mutation 403s (the toast funnel), read 403s
  (each phase-6 query hook), self-demotion/self-removal success, and denied-screen mounts all
  re-ask `/me`, so demotions *and* promotions re-gate the console.
- Optimistic rollbacks are workspace-guarded (a slow mutation can no longer restore tenant A's
  rows into tenant B's view); the audit flatten dedupes by id (offset drift on an append-only
  ledger); the audit table's `aria-rowcount` uses ARIA's `-1` unknown-total sentinel while pages
  remain; Load more no longer disables the focused control; closing the detail panel restores
  focus; the date-range picker allows single-day windows and validates bounds with the codec's own
  rule; the mock's header-workspace resolution mirrors the backend's exact 404/400 answers.

---

## What we learn

- Frontend RBAC done right — capabilities over role strings, the gate as UX with the backend as sole authority, and the stale-role race.
- Where a permission rule *lives* (a feature hook), mirroring the backend's "one place" discipline.
- Handling bearer-credential URLs (invite tokens) and shown-once secrets (`raw_key`) without leaking them into caches, logs, or telemetry.
- URL-synced, cursor-paginated, filterable read views (the audit log) as shareable state.
- SSR theme resolution without FOUC, and full light/dark token parity to WCAG AA.
- i18n scaffolding as a seam — installing the formatting and provider boundaries before the translations exist.
- Production hardening as a CI ratchet: strict nonce-based CSP + security headers, PII-scrubbed observability, Core Web Vitals and bundle budgets that block the merge.
- Portable deployment (Vercel or static Docker) for a self-hosted product, matching the backend's Docker story.
