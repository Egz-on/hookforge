# Phase 5 — Marketing, Docs & SDKs (Weeks 18-22)

> **Goal:** Ship the public "Signal Room" marketing site — a live-wire hero over a redesigned dark command strip — plus the integrated MDX docs and SDK pages, all statically rendered, fast, and reachable without a login.

---

## What we're building

The public face of Hookforge. Everything before this phase lived behind auth in the `(app)` route group; Phase 5 opens a second, **anonymous** surface: a landing page, two SDK pages (Python + JavaScript), and the full documentation set rendered from MDX through the design system. It is a *content* phase, not a *data* phase — the pages fetch nothing from the backend, ship almost no client JavaScript, and are pre-rendered at build time. The only interactive islands are the command strip (copy the install line) and the hero's live-wire board (a looping, synthetic delivery animation).

By the end of this phase the public site must:

1. serve a landing page in its own `(marketing)` route group with a marketing-only root layout (no app shell, no auth, no data provider),
2. render the hero as **the wire** — a live delivery board (`your app → Hookforge → your endpoints`) driven by a deterministic, network-free demo source — sitting above a **redesigned dark command strip** for `pip install hookforge` / `npm install hookforge` (explicitly *not* a light tabbed terminal),
3. present the how-it-works (`sign → queue/retry → deliver/log`), features, self-host, and final-CTA sections in developer-first copy,
4. render two SDK pages that reproduce the three-line integration for Python and JavaScript with working copy buttons, consistent with `sdks/python` and `sdks/javascript` in the repo,
5. render the docs (`content/docs/**.mdx`) through the design system — a docs shell with a sidebar, scroll-spy TOC, build-time-highlighted code blocks, and tabbed code — mirroring the structure of the backend `docs/`,
6. be **statically generated** (SSG/RSC): every route pre-rendered, syntax highlighting done at build time, client hydration limited to the two islands,
7. be discoverable — per-route metadata, a dynamic `opengraph-image`, `sitemap.ts`, `robots.ts`, and JSON-LD — and meet the performance budget (fast LCP, no CLS from fonts, minimal JS).

---

## Before you start — current state

The frontend is greenfield and this is the **fifth** phase; it builds only on what Phases 1-4 delivered (per `docs/frontend/overview.md`, *Roadmap*). Phase 5 introduces the first pages that are *not* behind the auth wall, so the central integration risk is coexistence: the new `(marketing)` group must live beside the `(app)` dashboard without inheriting its shell, its `QueryClientProvider`, or its middleware guard. Nothing here calls `lib/api`; the backend contract in `openapi.json` is consumed only indirectly (the docs *describe* it, the SDK pages *quote* it).

| State | Status | What remains for Phase 5 |
|---|---|---|
| A public, unauthenticated surface | ✗ Everything so far is under `(app)` behind the Phase 2 middleware guard | The `(marketing)` route group + its own root layout, excluded from the auth matcher |
| The hero live-wire board | ⏳ The *presentational* `WireBoard` + `DeliveryEvent` view-model exist (Phase 4) but only run on the real, JWT-authenticated WebSocket | A **demo data source** (network-free, deterministic) that feeds the same view-model so the board runs on a public page |
| Install command surface | ✗ None | The redesigned dark **command strip** island (pip/npm tabs, copy, package-manager memory) |
| Rendered documentation | ✗ Docs live as MkDocs-flavored Markdown in the backend `docs/` | An **MDX pipeline** + `content/docs/**` re-authored for MDX, rendered through DS components |
| SDK pages | ✗ None | Two static pages consistent with `sdks/python` + `sdks/javascript` |
| SEO / discoverability | ✗ Dashboard pages are `noindex` | Per-route metadata, `opengraph-image`, `sitemap.ts`, `robots.ts`, JSON-LD |

### Frontend that already exists (from Phase 4 — don't recreate it)

Several assets Phase 5 needs are already built by earlier frontend phases; Phase 5 **reuses** them and must not rebuild them.

| Asset | Where | What remains for Phase 5 |
|---|---|---|
| Design-system primitives — `Button`, `Panel`, `StatusPill`, `Table`, `Tabs`, `Kbd` | `components/ui/*` (Phase 1) | Compose them into marketing/docs views; add no new primitives beyond content-specific ones |
| "Signal Room" tokens + light/dark theme + `next/font` setup (Clash Display / Geist Sans / Geist Mono) | `app/globals.css`, `lib/theme` (Phase 1) | Reuse the CSS variables; tune the marketing **font-preload** subset (hero display + body) |
| `StatusPill` semantic-state mapping (success/pending/retrying/failed) | `components/ui/status-pill.tsx` (Phase 3) | Reuse to color the hero board nodes and the docs "delivery states" table |
| The presentational `WireBoard` + `DeliveryEvent` domain view-model | `features/deliveries/components/wire-board.tsx`, `lib/domain/delivery.ts` (Phase 4) | Feed it a **demo** source instead of `lib/realtime`; add a reduced-motion static frame |
| App shell, `QueryClientProvider`, `⌘K`, theme toggle | `app/(app)/layout.tsx`, `components/app-shell/*` (Phase 2) | Do **not** mount on marketing; the marketing layout is deliberately lighter |
| Auth middleware (route guard + refresh) | `middleware.ts` (Phase 2) | **Exclude** `(marketing)` + `/docs` + `/sdks` from the matcher so they stay public |
| Test harness — Vitest + Testing Library + MSW, Playwright, axe, Storybook | `vitest.config.ts`, `playwright.config.ts` (Phase 1) | Add content/SEO/perf specs; no harness changes |

---

## Architecture decisions

The reasoning is the payload here — most of these are content-platform decisions with no backend analog, so they are the phase's true learnings.

| # | Decision | Choice | Reasoning |
|---|---|---|---|
| 1 | Marketing isolation | A dedicated `(marketing)` **route group** with its own root layout, sibling to `(app)` | Anonymous visitors must not download the dashboard shell, the `QueryClientProvider`, or the auth runtime; a separate root layout is the only clean seam in the App Router (overview.md, *Routing / App*) |
| 2 | Rendering strategy | **Static (SSG/RSC) by default** — `dynamic = "force-static"`, `revalidate = false`; RSC everywhere, `"use client"` only for islands | The content changes at deploy time, not per request; static HTML is the fastest, cheapest, most cacheable, and most SEO-legible option |
| 3 | The hero board data | Reuse the pure `WireBoard` but drive it with a **synthetic demo source** (`lib/demo`), never `lib/realtime` | The page is public and unauthenticated; the real WS requires a JWT and closes `4401` without one (overview.md; `sdk-python.md` §Realtime). Demo mode keeps the visual identity with zero backend coupling |
| 4 | Islands boundary | Only `CommandStrip`, `CopyButton`, and `WireBoard(demo)` are client components | Everything else is server-rendered static HTML; hydration cost is bounded to three small, well-scoped interactions |
| 5 | Docs source of truth | Re-author the backend `docs/` into `content/docs/**.mdx`; a Zod-validated manifest mirrors `mkdocs.yml`'s `nav` | The repo docs use MkDocs/pymdownx syntax (`=== "Python"` tabs, `!!! note` admonitions, material icons) that MDX can't render; re-authoring maps them to DS components while preserving structure parity |
| 6 | MDX compilation | Compile MDX at **build time** in RSC (`next-mdx-remote/rsc`), map HTML elements → DS components | No client MDX runtime, no `dangerouslySetInnerHTML` of untrusted HTML; the component mapping is where the design system meets the content |
| 7 | Syntax highlighting | **Shiki at build time** (dual light/dark theme from Signal Room tokens), not client-side Prism | Zero client JS, no FOUC/re-highlight flash, theme-accurate; the trade-off (slower builds, no runtime re-tokenize) is irrelevant for static content |
| 8 | Copy interaction | A tiny `CopyButton` island wrapping the statically-highlighted `<pre>` | The code is pre-rendered on the server; only the button hydrates. Clipboard needs the client, nothing else does |
| 9 | Data layer | **No `lib/api`, no TanStack Query, no Zod-at-the-edge** on marketing/docs | These pages fetch nothing; mounting the data layer would ship the dashboard's C-layer to anonymous visitors for no benefit (overview.md, *dependency rule*) |
| 10 | SEO surface | `generateMetadata` per route + `opengraph-image.tsx` (`next/og`, Signal Room palette/fonts) + `sitemap.ts` + `robots.ts` + JSON-LD (`SoftwareApplication`, `TechArticle`, `BreadcrumbList`) | Marketing/docs are the indexable surface; the dashboard stays `noindex`. OG images are generated, not hand-drawn, so they stay in sync with route titles |
| 11 | Font strategy | Self-hosted via `next/font` (from Phase 1); **preload only** the hero display cut + body; `swap` + `size-adjust` fallbacks | Fonts are the main CLS/LCP risk on a content site; preloading the minimal set and reserving metrics kills layout shift while keeping the display face for restraint |
| 12 | Anti-corruption for the demo | The demo source emits the **same `DeliveryEvent` view-model** the real client emits | The presentational `WireBoard` never learns whether it's fed live or synthetic data — the seam is a view-model, not a fixture type (overview.md, *no SDK type leaks up*) |

---

## Expanded checklist

Organized by the frontend layers. Implemented July 2026 — items whose built shape differs from the plan carry an *as built* pointer (details in the as-built notes near the end).

### A. UI / Components

- [x] `MarketingHeader` / `MarketingFooter` — thin nav (Product, Docs, SDKs, GitHub, "Open dashboard"), theme toggle reused; **not** the app shell
- [x] `Hero` — display headline + subhead + primary/secondary CTA; hosts the `WireBoard(demo)` and the `CommandStrip`
- [x] `CommandStrip` (presentational shell) — dark, hairline-bordered, mono; receives `packages`, `active`, `onSelect`, `onCopy` as props (the state lives in a hook)
- [x] `WireBoardDemo` wrapper — *as built:* no wrapper needed; the Phase-4 `WireBoard` is already demo-driven with a server-rendered reduced-motion frame (see as-built notes)
- [x] `StepRow` / `HowItWorks` — three numbered steps (`sign → queue/retry → deliver/log`) with mono captions and `StatusPill` accents
- [x] `FeatureCard` / `FeatureGrid` — hairline panels (HMAC signing, exponential-backoff retries, dead-letter, live board, analytics, self-host)
- [x] `SelfHostSection` — the "own your data" pitch + a `CommandStrip` variant for the `docker compose` line
- [x] `CTABanner` — final call to action → `/docs/quickstart`
- [x] `SdkHero` / `ThreeLineSnippet` / `ResourceTable` — SDK-page composition (install strip, the 3-line send, the resource map)
- [x] `CopyButton` (island) — clipboard write, `aria-live` "Copied" confirmation, `insecure-context` fallback (select-all)
- [x] `CodeBlock` — renders Shiki's pre-built HTML string; owns the `CopyButton` slot and the language label
- [x] `CodeTabs` (island) — Radix `Tabs` wrapper for `=== "Python"/"JavaScript"` blocks; roving focus, remembers the choice
- [x] `Callout` — admonition (`note`/`warning`/`danger`/`info`) mapped from `!!!` blocks; icon + semantic border
- [x] `DocsShell` — sidebar + content + TOC grid; skip-link; landmark `nav`/`main`
- [x] `DocsSidebar` (presentational tree) — sections from the manifest, active-route highlight
- [x] `DocsTOC` — on-page heading list, active-heading highlight (state in a hook)
- [x] `DocsBreadcrumb` / `DocsPager` (prev/next) — derived from the manifest order
- [x] Reuse: `Button`, `Panel`, `StatusPill`, `Table`, `Tabs`, `Kbd` (delivered in Phase 1/3 — reference)

### B. Features / State

- [x] `useCommandStrip()` — *as built:* `usePersistedPreference("hf.pkgmgr")` inside `CommandStrip` (Phase-4 hook reused)
- [x] `useCopyToClipboard()` — `navigator.clipboard.writeText` with a timed "copied" flag and an insecure-context fallback path
- [x] `useWireDemo({ frozen })` — delivered in Phase 4 (`features/deliveries/hooks/use-wire-demo.ts` + `lib/demo/wire-simulation.ts`); reduced-motion renders the server frame
- [x] `useActiveHeading(ids)` — scroll-spy for `DocsTOC` via `IntersectionObserver`, rootMargin tuned so the "current" heading flips near the top
- [x] `useDocsNav()` — *as built:* server-side `resolveDocNav()` in `lib/content/manifest.ts`; the docs chrome is RSC, so no client hook is needed
- [x] Reuse: `useTheme()` (delivered in Phase 1 — reference)
- [x] **No** TanStack Query queries/mutations added — marketing/docs hold only local UI state (decision #9)

### C. Data / API

- [x] `lib/content/loader.ts` — enumerate `content/docs/**.mdx`, parse frontmatter, return typed doc records (build-time, `fs` in RSC only)
- [x] `lib/content/frontmatter.ts` — **Zod** schema for frontmatter (`title`, `description`, `order`, `section`, `slug?`); parse-or-throw at build
- [x] `lib/content/manifest.ts` — build the Zod-validated docs nav tree (mirrors `mkdocs.yml` `nav`); the single source for sidebar, pager, breadcrumb, `sitemap`, `generateStaticParams`
- [x] `lib/content/mdx.ts` — the `next-mdx-remote/rsc` compile call + the element→DS component map (`h1..h6`, `a`, `pre`, `code`, `Callout`, `CodeTabs`) + remark/rehype plugin chain
- [x] `lib/content/highlight.ts` — a singleton Shiki highlighter (dual theme), `highlight(code, lang) → html`; wired via `rehype-pretty-code`
- [x] `lib/content/toc.ts` — extract the heading tree (id + depth + text) from the compiled MDX for `DocsTOC`
- [x] `lib/demo/wire-fixtures.ts` — *as built:* the seeded schedule lives in `lib/demo/wire-source.ts` (`createWireDemoSource`) + `wire-simulation.ts`
- [x] `lib/demo/wire-source.ts` — the demo "source" that replays the schedule on a timer and yields `DeliveryEvent`s (the fake analog of `lib/realtime`, **same output type**)
- [x] `lib/seo/metadata.ts` — a `buildMetadata()` factory (title template, canonical, OG/twitter) used by every route's `generateMetadata`
- [x] `lib/seo/jsonld.ts` — typed builders: `SoftwareApplication` (home), `TechArticle` (docs), `BreadcrumbList` (docs), `Organization`
- [x] `lib/seo/routes.ts` — the canonical route list (marketing + generated docs slugs) shared by `sitemap.ts` and internal-link checks
- [x] **No** new `lib/api` methods, **no** new Zod DTO schemas at the HTTP edge (there is no HTTP edge on these pages) — `lib/api` remains a Phase-2 reference

### D. Routing / App

- [x] `app/(marketing)/layout.tsx` — *as built:* one shared root layout mounts theme only; heavy providers live in the app/console group layouts, and the marketing group layout adds header/footer (same isolation, one `<html>`)
- [x] `app/(marketing)/page.tsx` — the landing page (static)
- [x] `app/(marketing)/sdks/[lang]/page.tsx` + `generateStaticParams` → `["python","javascript"]`
- [x] `app/(marketing)/docs/page.tsx` + `docs/[slug]/page.tsx` — *as built:* two routes instead of `[[...slug]]` (Next 16 forbids metadata-image routes under an optional catch-all); `generateStaticParams` from the manifest, MDX in `DocsShell`
- [x] `app/(marketing)/opengraph-image.tsx` + a per-docs `opengraph-image.tsx` — `next/og` `ImageResponse`, Signal Room palette + fonts
- [x] `app/sitemap.ts` — enumerate marketing + docs routes from `lib/seo/routes.ts`
- [x] `app/robots.ts` — allow marketing/docs; disallow `/app` (dashboard) and API-ish paths; point at the sitemap
- [x] `app/manifest.ts` — PWA-lite metadata (name, theme-color = ink, generated `app/icon.tsx`)
- [x] Static config on each route — `export const dynamic = "force-static"`, `dynamicParams = false` for the docs catch-all
- [x] `middleware.ts` matcher — *as built:* no edit needed; `proxy.ts` gates an enumerated app-path list, so new public routes are public by default (they receive the public CSP tier)

### E. Tests

- [x] Unit: `frontmatter` Zod (accept valid, reject missing `title`); `manifest` ordering + prev/next; `highlight()` output snapshot (stable tokens, both themes); `useCommandStrip` persistence; `useWireDemo` determinism + `frozen` single-frame; `useActiveHeading` flip logic; `CopyButton` clipboard (mock) + fallback; `CodeTabs` keyboard/roving-focus; `jsonld` builders emit valid schema.org shapes; `sitemap`/`routes` enumeration matches `generateStaticParams`
- [x] E2E (Playwright): landing renders with JS disabled (SSG proof); copy-the-install flow; docs sidebar navigation + active-TOC on scroll; `prefers-reduced-motion` freezes the board (one frame, no timers); `/sitemap.xml`, `/robots.txt`, and an `opengraph-image` route each return the right content-type
- [x] axe: landing, an SDK page, and a docs page — zero violations; focus-visible on tabs/links; heading order
- [x] Perf budget — *as built:* script-transfer budget asserted in `tests/e2e/marketing.spec.ts`; fonts self-hosted with metric fallbacks (Phase 1); Lighthouse CI sign-off → Phase 6

---

## Detailed flows

### Landing page composition (static, server-rendered)

```
Request "/"  (build time → static HTML; runtime → CDN cache hit)
      │
      ▼
app/(marketing)/layout.tsx   → header, footer, fonts, theme  (RSC, no QueryProvider)
      │
      ▼
app/(marketing)/page.tsx     → Hero · HowItWorks · Features · SelfHost · CTA   (all RSC)
      │
      ├── <Hero>
      │     ├── headline / CTA            → static HTML
      │     ├── <CommandStrip>  (island)  → hydrates: tab state + copy
      │     └── <WireBoardDemo> (island)  → hydrates: useWireDemo loop
      │
      └── everything else                 → static HTML, 0 JS
```

> **Note:** the two islands are the *only* JavaScript on the landing route. The board's first paint is a server-rendered static frame (also the reduced-motion frame), so the hero is meaningful before hydration and never shifts layout.

### MDX docs page — build pipeline

```
content/docs/quickstart.mdx
      │  (build time, RSC)
      ▼
gray-matter/frontmatter → Zod parse ──(invalid)──▶ build fails loudly
      │  valid
      ▼
next-mdx-remote/rsc compile
      ├── remark-gfm (tables, autolinks)
      ├── rehype-slug + rehype-autolink-headings (anchors)
      ├── rehype-pretty-code → Shiki (dual theme, build-time HTML)
      └── component map: h1..h6/a/pre/code/Callout/CodeTabs → DS components
      │
      ▼
<DocsShell sidebar={manifest} toc={extractToc(mdx)}>{compiled}</DocsShell>
      │
      ▼
static HTML  (syntax colors baked in, copy buttons as the only islands)
```

```mermaid
sequenceDiagram
    participant B as Next build
    participant M as lib/content manifest
    participant P as MDX compile (RSC)
    participant S as Shiki (build-time)
    participant H as Static HTML
    B->>M: enumerate content/docs/** + Zod frontmatter
    M-->>B: manifest (nav order, slugs)
    B->>B: generateStaticParams(slugs)
    loop each doc slug
        B->>P: compile MDX + component map
        P->>S: highlight code fences (dual theme)
        S-->>P: pre-tokenized HTML
        P-->>H: server-rendered page (islands = CopyButton only)
    end
```

### Hero wire — demo source state machine

The board is the Phase-4 presentational component; here each node walks a scripted lifecycle from `lib/demo`, not the live WebSocket.

```mermaid
stateDiagram-v2
    [*] --> idle: seed schedule
    idle --> signing: tick (event emitted)
    signing --> pending: queued
    pending --> success: 2xx (green)
    pending --> retrying: non-2xx (amber, backoff)
    retrying --> success: retry 2xx
    retrying --> failed: retries exhausted (red)
    success --> idle: fade, recycle
    failed --> idle: fade, recycle
    idle --> frozen: prefers-reduced-motion
    frozen --> [*]: static frame, no timers
```

> **Why a demo source, not the real feed:** `GET /ws/deliveries?token=<jwt>` is auth-gated and closes `4401` without a valid **access** JWT (`sdk-python.md` §Realtime). A public page has no token, so the hero replays a deterministic schedule through the same `DeliveryEvent` view-model. The board component is byte-identical to the dashboard's — only its source differs.

### Command strip — copy flow

```
[ pip  | npm ]  pip install hookforge                         [copy]
   ▲tabs            ▲ mono, tabular, hairline border            ▲island
      │                                                            │
useCommandStrip: active tab (localStorage "hf.pkgmgr")            │
                                                                   ▼
                                            useCopyToClipboard → navigator.clipboard
                                              ├── ok  → aria-live "Copied", 1.5s reset
                                              └── insecure ctx / denied → select text, tooltip
```

---

## The MDX pipeline (technical detail)

The docs are the largest piece of C-layer work, and the only place the design system is applied to authored content.

- **Source & parity.** `content/docs/**.mdx` mirrors the backend `docs/` set that `mkdocs.yml` publishes: `index`, `quickstart`, `api-reference`, `sdk-python`, `sdk-javascript`, `integrations`, `webhook-security`, `self-hosting`. The internal phase docs (`faza*`, `erd`, `overview`) are **excluded**, exactly as `mkdocs.yml`'s `exclude_docs` does — they never enter `content/`.
- **Frontmatter contract (Zod).** Every MDX file carries `title`, `description`, `order`, `section`; the loader parses it and *throws at build* on a violation, so a malformed doc can never ship. This is the content-side analog of Zod-at-the-edge in the dashboard.
- **The manifest is the spine.** `lib/content/manifest.ts` produces one ordered tree consumed by the sidebar, the prev/next pager, the breadcrumb, `generateStaticParams`, and `sitemap.ts`. There is exactly one ordering, defined once.
- **Component map.** MDX intrinsic elements are remapped to DS components: `h2/h3` gain anchored ids (`rehype-slug` + `rehype-autolink-headings`), `a` becomes an internal/external-aware `Link`, `pre`/`code` become `CodeBlock`, and two custom components — `<Callout>` and `<CodeTabs>` — replace MkDocs' `!!!` admonitions and `=== "…"` tabbed fences.
- **Highlighting.** `rehype-pretty-code` drives Shiki once, at build, emitting dual-theme HTML (a `data-theme` swap, no runtime re-highlight). The themes are derived from the Signal Room tokens so code matches the console, not a generic editor palette.
- **Sanitization.** Even though the content is first-party and trusted, the rehype chain still runs `rehype-sanitize` with an allowlist that permits only the mapped components — defense in depth against a future authoring mistake injecting raw HTML.

---

## SEO & discoverability (technical detail)

| Surface | Mechanism | Notes |
|---|---|---|
| Titles / descriptions | `generateMetadata` per route via `lib/seo/metadata.ts` | Title template `"%s · Hookforge"`; docs pull title/description from frontmatter |
| Canonical + `metadataBase` | Set on the marketing layout | Prevents duplicate-URL dilution; canonical per docs slug |
| Open Graph image | `opengraph-image.tsx` (`next/og` `ImageResponse`) | Rendered with Signal Room ink/violet + Geist; per-docs image carries the page title |
| Sitemap | `app/sitemap.ts` from `lib/seo/routes.ts` | Marketing + every generated docs slug; regenerated at build |
| Robots | `app/robots.ts` | Allow marketing/docs, **disallow the dashboard** (`/app`), reference the sitemap |
| Structured data | `lib/seo/jsonld.ts` `<script type="application/ld+json">` | `SoftwareApplication` (home), `TechArticle` + `BreadcrumbList` (docs) |

> **Why generated OG images:** hand-made social cards drift out of sync with page titles. `next/og` renders them from the same title string the `<title>` uses, so they can never disagree — and they render in the brand palette for free.

---

## UI / Components layer

Component catalog for the phase (presentational, no data, no rules).

| Component | Kind | Props (shape) | Notes |
|---|---|---|---|
| `MarketingHeader` / `MarketingFooter` | RSC | `{ nav }` | Marketing chrome; theme toggle reused |
| `Hero` | RSC | — | Hosts the two islands |
| `CommandStrip` | **island** | `{ packages, active, onSelect, onCopy }` | Dark redesigned strip; state in `useCommandStrip` |
| `WireBoardDemo` | **island** | `{ frozen }` | Wraps Phase-4 `WireBoard`; source = `useWireDemo` |
| `HowItWorks` / `StepRow` | RSC | `{ steps }` | `sign → queue/retry → deliver/log` |
| `FeatureGrid` / `FeatureCard` | RSC | `{ features }` | Hairline panels |
| `SelfHostSection` | RSC | — | Includes a `docker compose` `CommandStrip` |
| `CTABanner` | RSC | `{ href }` | → `/docs/quickstart` |
| `SdkHero` / `ThreeLineSnippet` / `ResourceTable` | RSC | `{ lang, snippet, rows }` | SDK-page pieces |
| `CodeBlock` | RSC | `{ html, lang }` | Shiki HTML + `CopyButton` slot |
| `CopyButton` | **island** | `{ text }` | Clipboard + `aria-live` |
| `CodeTabs` | **island** | `{ tabs }` | Radix `Tabs`; remembers choice |
| `Callout` | RSC | `{ kind, children }` | note/warning/danger/info |
| `DocsShell` / `DocsSidebar` / `DocsTOC` / `DocsBreadcrumb` / `DocsPager` | RSC (TOC state via hook) | `{ manifest, toc, slug }` | Docs layout + navigation |

---

## Features / State layer

Hooks (view-model logic; "hooks conduct, components render"). No server state — TanStack Query is absent by design.

| Hook | Signature | Responsibility |
|---|---|---|
| `useCommandStrip` | `() → { active, select }` | Package-manager tab; persists to `localStorage` |
| `useCopyToClipboard` | `() → { copied, copy(text) }` | Clipboard write + insecure-context fallback |
| `useWireDemo` | `({ frozen }) → DeliveryEvent[]` (rolling) | Deterministic demo loop; pauses off-screen / hidden; single frame when `frozen` |
| `useActiveHeading` | `(ids) → activeId` | Scroll-spy for the TOC (`IntersectionObserver`) |
| `useDocsNav` | `(slug) → { section, prev, next, breadcrumb }` | Resolve current doc against the manifest |
| `useTheme` | `() → { theme, setTheme }` | Delivered in Phase 1 — reference |

---

## Data / API layer

No HTTP/WS is added this phase; the "data" here is build-time content plus the demo source. The dependency rule still holds — components read these through hooks, never directly.

| Module | Export | Kind / Zod / mapper |
|---|---|---|
| `lib/content/loader` | `getAllDocs()` / `getDoc(slug)` | Build-time `fs`; returns typed records |
| `lib/content/frontmatter` | `FrontmatterSchema` | **Zod** — parse-or-throw at build |
| `lib/content/manifest` | `buildManifest()` | Zod-validated nav tree; single source of ordering |
| `lib/content/mdx` | `compileDoc(source)` | `next-mdx-remote/rsc` + component map |
| `lib/content/highlight` | `getHighlighter()` / `highlight()` | Shiki singleton, dual theme |
| `lib/content/toc` | `extractToc(mdx)` | Heading tree for `DocsTOC` |
| `lib/demo/wire-fixtures` | `SCHEDULE` | Deterministic `DeliveryEvent[]` fixtures |
| `lib/demo/wire-source` | `createDemoSource()` | Timer replay → yields `DeliveryEvent` (same type as `lib/realtime`) |
| `lib/seo/metadata` | `buildMetadata()` | Metadata factory |
| `lib/seo/jsonld` | `softwareApp()` / `techArticle()` / `breadcrumbs()` | schema.org builders |
| `lib/seo/routes` | `allRoutes()` | Shared by `sitemap` + link checks |

> **Anti-corruption:** `lib/demo` depends **on** `lib/domain` (`DeliveryEvent`), never the reverse, and never on `lib/api`/`lib/realtime`. The `WireBoard` cannot tell a real event from a demo one — the only shared surface is the view-model.

---

## Routing / App layer

| Route | Rendering | Guard | Notes |
|---|---|---|---|
| `app/(marketing)/layout.tsx` | RSC, static | public | Marketing chrome; no `QueryClientProvider` |
| `/` | SSG | public | Landing; two islands |
| `/sdks/[lang]` | SSG (`generateStaticParams` python·javascript) | public | SDK pages |
| `/docs/[[...slug]]` | SSG (`generateStaticParams` from manifest, `dynamicParams=false`) | public | MDX in `DocsShell` |
| `/opengraph-image` (+ per-docs) | build-time image | public | `next/og` `ImageResponse` |
| `/sitemap.xml` | `sitemap.ts` | public | From `lib/seo/routes` |
| `/robots.txt` | `robots.ts` | public | Disallow `/app` |
| `middleware.ts` matcher | — | — | **Edited** to exclude marketing/docs/sdks + static/SEO files (Phase 2 — reference) |

> **Why `dynamicParams = false` on docs:** the set of docs is fixed at build; an unknown slug should 404, not attempt a runtime render of content that doesn't exist. This also guarantees the sitemap and the rendered set can't diverge.

---

## Accessibility & security — notes

- **Focus & keyboard.** `CodeTabs` uses Radix `Tabs` (roving `tabindex`, arrow-key movement). The docs shell has a visible **skip-to-content** link, landmark `nav`/`main`, and a single focus ring reused from the token set. 44px targets on nav and copy buttons.
- **Copy feedback.** `CopyButton` announces "Copied" via an `aria-live="polite"` region — screen-reader users get the same confirmation as the visual tooltip; the button is a real `<button>`, not a click-handler `<div>`.
- **Motion.** `prefers-reduced-motion` freezes the hero board to a single static frame (no timers, no `requestAnimationFrame`), and the copy tooltip fades are dropped. The reduced-motion frame is the same one the server renders.
- **Headings & TOC.** One `h1` per page; the MDX map keeps heading order intact; the scroll-spy TOC is decorative and never traps focus.
- **MDX safety.** MDX is compiled at **build time from first-party repo content only** — no user-authored MDX is ever executed, so there is no arbitrary-component/JSX-injection vector. `rehype-sanitize` with a component allowlist runs anyway (defense in depth).
- **CSP.** The static site ships a strict Content-Security-Policy (no inline scripts; the island bundles are hashed/nonced); external links use `rel="noopener noreferrer"`. Because there are no inline event handlers, `unsafe-inline` is not required for scripts.
- **No tokens on marketing.** These pages never touch auth: no access/refresh token is read or written, nothing is persisted except the cosmetic `hf.pkgmgr` package-manager preference. The dashboard's token handling (Phase 2) is not imported here.
- **Surfacing backend safety guidance.** The docs render — verbatim through the DS — the backend's security guidance: the **raw-body pitfall**, **at-least-once dedupe**, **HMAC verification**, TLS-verify-always, and the **SSRF** caveats around endpoint URLs (`webhook-security.md`). The UI's job is to present these prominently, not to re-implement them.

---

## In-depth clarifications — design decisions

### A) Why a separate `(marketing)` root layout instead of reusing the app shell

The dashboard shell mounts `QueryClientProvider`, the `⌘K` command menu, the workspace context, and the auth-aware header — all of which are dead weight (and privacy surface) for an anonymous visitor reading the docs. In the App Router, the only way to give a subtree a *different root* — different `<html>`-level providers, different metadata base, different font preload — is a sibling route group with its own layout. So `(marketing)` and `(app)` are peers, each with a root layout; the marketing one is deliberately spartan. The alternative (one shared layout with conditional providers) leaks the dashboard bundle into the marketing route's client graph and couples the two surfaces' evolution.

### B) Why the hero runs on synthetic data, not the real WebSocket

The wire is the product's signature, so the landing page must *show* it moving. But the real feed (`/ws/deliveries`) requires an access JWT and rejects anonymous connections at the handshake (`4401`). Rather than stand up a public, unauthenticated "demo tenant" on the backend (a real attack surface and a moving dependency), Phase 5 replays a deterministic schedule through the *same* `DeliveryEvent` view-model the live client emits. Benefits: the board component is unchanged and untested-twice; the animation is deterministic (good for SSR snapshots and visual regression); and the marketing page has **zero** backend coupling, so it can be statically hosted anywhere. The cost — the numbers aren't "real" — is acceptable for a hero illustration and is what every comparable product does.

### C) Why build-time Shiki instead of client-side highlighting

Client highlighters (Prism/highlight.js) ship a tokenizer + grammars to every visitor and either flash unhighlighted code first or block paint. For a docs site that's a large, recurring cost on content that never changes at runtime. Shiki runs once at build, emits fully-colored HTML in the brand palette, and supports dual light/dark via a `data-theme` swap with no JS. The trade-offs — longer builds and no runtime re-tokenization — don't matter for static content. The only island left in a code block is the copy button, which is a few lines.

### D) Why re-author MDX instead of auto-importing the repo Markdown

The backend `docs/` is MkDocs-flavored: `=== "Python"` content tabs, `!!! note` admonitions, `:material-*:` icons, `pymdownx` superfences. None of that is valid MDX, and a naive import would render broken syntax. Re-authoring into `content/docs/**.mdx` maps each construct to a DS component (`CodeTabs`, `Callout`) and lets code blocks flow through Shiki. The real cost is **two copies to keep in sync**; the mitigation is a structure-parity test (the MDX set must match `mkdocs.yml`'s `nav`, minus `exclude_docs`) plus treating the backend Markdown as the canonical wording during review. The alternative — a runtime Markdown renderer with custom MkDocs-shim plugins — is more code, ships a client renderer, and still needs bespoke handling for every pymdownx extension.

### E) Why marketing carries no data layer

Adding `QueryClientProvider` and the typed client "just in case" would pull the dashboard's C-layer — fetcher, refresh logic, Zod DTO schemas — into the client graph of pages that fetch nothing. That's slower, larger, and a needless attack surface on the one surface that must be bullet-proof and cacheable. Marketing state is purely local (a tab choice, a copied flag, a scroll position), so plain hooks suffice. If a future page genuinely needs live data (e.g. a public status page), it can opt back in per-route without changing this default.

### F) The islands boundary and its failure modes

Only three components hydrate. The **command strip** degrades gracefully: with JS off, the install line is still visible and selectable, just without one-click copy; in an insecure context where `navigator.clipboard` is unavailable, the button falls back to selecting the text. The **wire board** first-paints the server frame, so it's meaningful pre-hydration and never shifts layout; it pauses via `IntersectionObserver` when scrolled away and via `visibilitychange` when the tab is hidden, so an idle marketing tab burns no CPU. Reduced-motion short-circuits the loop entirely. This keeps the "one orchestrated moment" (overview.md, *Motion*) from becoming a battery drain.

---

## Folder structure (Phase 5 additions)

```
app/
  (marketing)/                        ★ new anonymous route group
    layout.tsx                        ★ marketing root layout (no QueryProvider)
    page.tsx                          ★ landing
    opengraph-image.tsx               ★ home OG (next/og)
    manifest.ts                       ★ web manifest
    sdks/[lang]/page.tsx              ★ Python + JS SDK pages
    docs/[[...slug]]/
      page.tsx                        ★ MDX docs (catch-all, SSG)
      opengraph-image.tsx             ★ per-docs OG
  sitemap.ts                          ★ marketing + docs routes
  robots.ts                           ★ allow docs, disallow /app
  middleware.ts                       (Phase 2 — edit matcher to exclude marketing)
components/
  marketing/                          ★ Hero, HowItWorks, FeatureGrid, SelfHost, CTA, headers
  docs/                               ★ DocsShell, Sidebar, TOC, Breadcrumb, Pager, Callout
  ui/
    command-strip.tsx                 ★ redesigned dark install strip
    code-block.tsx                    ★ Shiki HTML + copy
    code-tabs.tsx                     ★ Radix tabs for =/=== fences
    copy-button.tsx                   ★ clipboard island
features/
  deliveries/components/wire-board.tsx  (Phase 4 — reference, reused in demo mode)
lib/
  content/                            ★ loader, frontmatter(Zod), manifest, mdx, highlight, toc
  demo/                               ★ wire-fixtures, wire-source (DeliveryEvent, no network)
  seo/                                ★ metadata, jsonld, routes
content/
  docs/                               ★ index, quickstart, api-reference, sdk-python,
                                        sdk-javascript, integrations, webhook-security,
                                        self-hosting  (.mdx, mirrors mkdocs nav)
```

---

## Testing plan

### Unit (Vitest + Testing Library, fakes/MSW)

- **Frontmatter Zod** — a valid file parses; a file missing `title` throws (build must fail, not render blank).
- **Manifest** — ordering follows `order`; `prev`/`next`/`breadcrumb` are correct at the ends and middle; the slug set equals `generateStaticParams`.
- **Highlight** — `highlight("const x = 1", "ts")` snapshot is stable and contains both theme layers; unknown language falls back without throwing.
- **`useCommandStrip`** — selecting `npm` persists `hf.pkgmgr`; a fresh mount reads it back; default is `pip`.
- **`useWireDemo`** — the same seed yields the same event order; `frozen:true` returns exactly one frame and starts no timers.
- **`useActiveHeading`** — the active id flips to the heading crossing the rootMargin line, not the last one fully on screen.
- **`CopyButton`** — clicking writes the exact install text (mocked `clipboard`), toggles `copied`, resets after the timeout; insecure-context path selects text instead of throwing.
- **`CodeTabs`** — arrow keys move focus (roving tabindex); the selected tab is remembered.
- **`jsonld`** — `softwareApp`/`techArticle`/`breadcrumbs` emit objects with the required schema.org keys and no `undefined`.

### E2E / Integration (Playwright, axe)

- **SSG proof** — load `/` with JavaScript disabled; the headline, install line, features, and a static board frame are all present (content isn't island-gated).
- **Copy flow** — click the strip's copy button; the clipboard holds `pip install hookforge`; switching to the `npm` tab and copying yields `npm install hookforge`.
- **Docs navigation** — from `/docs`, click through the sidebar to `quickstart`; the URL, `h1`, breadcrumb, and active sidebar item update; scrolling flips the active TOC entry.
- **Reduced motion** — with `prefers-reduced-motion: reduce`, the board shows one frame and no `requestAnimationFrame` fires (assert via a fake clock / no repaint).
- **SEO endpoints** — `/sitemap.xml` lists every docs slug; `/robots.txt` disallows `/app`; the home and a docs `opengraph-image` return `image/png` (or the `next/og` type).
- **axe** — landing, an SDK page, and a docs page each report zero violations; tab/link focus is visible; heading order is monotonic.
- **Perf** — Lighthouse/trace on `/`: LCP within budget, **CLS ≈ 0** (font metrics reserve space), transferred JS under the island budget.

---

## Dependencies

| Package | Status | Action |
|---|---|---|
| `next`, `react`, `react-dom` | ✔ present (Phase 1) | App Router, RSC, `next/og`, `next/font` — no install |
| `tailwindcss` (v4) + tokens | ✔ present (Phase 1) | Reuse; add marketing/docs utility layers |
| `@radix-ui/react-tabs` | ✔ present (Phase 1) | Reuse for `CodeTabs` |
| `zod` | ✔ present (Phase 2) | Reuse for frontmatter/manifest validation |
| `next-mdx-remote` | ➕ add | RSC MDX compile (`/rsc` entry) |
| `shiki` | ➕ add | Build-time syntax highlighting |
| `rehype-pretty-code` | ➕ add | Wire Shiki into the rehype chain (dual theme) |
| `remark-gfm` | ➕ add | Tables / autolinks in MDX |
| `rehype-slug`, `rehype-autolink-headings` | ➕ add | Heading anchors for the TOC |
| `rehype-sanitize` | ➕ add | Component-allowlist hardening |
| `gray-matter` | ➕ add (or use `next-mdx-remote` `parseFrontmatter`) | Frontmatter extraction |
| `@vercel/og` / `next/og` | ✔ built into Next | OG image rendering — no install |
| `@axe-core/playwright`, `playwright`, `vitest`, `@testing-library/*` | ✔ present (Phase 1) | Add content/SEO/perf specs |

> Phase 5 adds only **content-tooling** packages (MDX + rehype/remark + Shiki). It adds **no** runtime data dependencies — no HTTP client, no state library — because the surface fetches nothing.

---

## Out of scope (don't add these now)

- Members / RBAC UI, invitations, audit viewer → **Phase 6**.
- Production hardening — full a11y/perf/SEO audit sign-off, observability, deploy pipeline → **Phase 6**.
- Docs **search** (client index or Algolia) → **Phase 6** (or a fast-follow); the manifest is ready to feed it.
- Versioned docs / a docs version switcher → **deferred** (single "latest" set for now).
- An interactive **API playground** ("try it" against a live/demo backend) → **deferred**; the SDK/API pages stay static and quote the contract.
- A **public status page** or any live-data marketing widget beyond the demo board → **deferred** (would opt a route back into the data layer).
- Blog / changelog / CMS, newsletter capture, or any form that POSTs to the backend → **deferred / not planned**.
- Real live-wire feed on any public page (stays JWT-gated in `(app)`) → **Phase 4** territory, unchanged.
- i18n / localized content → **deferred**.

---

## Recommended implementation order

1. **Route group + layout** — scaffold `(marketing)` with its own root layout and a placeholder `/`; edit the Phase-2 middleware matcher to make it public. Prove the two groups coexist.
2. **Design-system content primitives** — `CommandStrip`, `CopyButton`, `CodeBlock`, `CodeTabs`, `Callout` in Storybook first (pure, testable).
3. **MDX pipeline** — `lib/content` (loader → frontmatter Zod → manifest → mdx compile → Shiki → toc); render one doc end-to-end.
4. **Docs shell** — `DocsShell` + sidebar/TOC/breadcrumb/pager from the manifest; migrate the full `content/docs/**` set with structure parity to `mkdocs.yml`.
5. **Demo source** — `lib/demo` fixtures + source; wrap the Phase-4 `WireBoard`; wire reduced-motion + off-screen pausing.
6. **Landing page** — compose Hero (board + strip) · HowItWorks · Features · SelfHost · CTA.
7. **SDK pages** — `/sdks/[lang]` with the three-line snippet and resource map, consistent with `sdks/`.
8. **SEO** — `metadata`/`jsonld`/`routes`, `opengraph-image`, `sitemap.ts`, `robots.ts`.
9. **Fonts & perf pass** — trim the preload set, verify CLS ≈ 0, confirm the island JS budget.
10. **Tests** — unit alongside each step; Playwright + axe + perf at the end.

---

## As-built notes (implementation, July 2026)

Recorded per the faza1.md convention: where the built code deviates from the plan above, the code is canonical and the reasons are tabled here.

| # | Plan said | As built | Why |
|---|---|---|---|
| 1 | `docs/[[...slug]]` optional catch-all | `docs/page.tsx` + `docs/[slug]/page.tsx` | Next 16 rejects metadata-image routes (`opengraph-image.tsx`) beneath an optional catch-all ("must be the last part of the URL"); the doc set is flat, so a single dynamic segment loses nothing and keeps the per-doc OG images |
| 2 | `rehype-sanitize` with a component allowlist | Custom `rehypeComponentAllowlist` (lib/content/allowlist.ts) + `remarkForbidEsm` (lib/content/mdx.ts) | `hast-util-sanitize` drops every node type it does not know — in an MDX tree *all* authored JSX (`<Callout>`, `<CodeTabs>`) is an `mdxJsxFlowElement`, so sanitize would delete the exact components the map renders. The custom plugin fails the build loudly instead. The ESM half lives at the remark stage because `next-mdx-remote` strips `import`/`export` before rehype ever runs |
| 3 | 8 docs (`index` … `self-hosting`) | 9 docs — `security-audit.mdx` added | `mkdocs.yml`'s `nav` publishes Security Audit and `exclude_docs` does not exclude it; the parity test (`docs-parity.test.ts`) holds the MDX set to the real nav |
| 4 | Edit the middleware matcher to exclude marketing | No edit | `proxy.ts` gates an *enumerated* list of app paths — new public routes can never be accidentally locked, which is exactly the property the plan wanted |
| 5 | Separate `(marketing)` root layout | Single root layout (theme only) + group layouts | Phase-1 as-built decision (see faza1.md): the root mounts only `ThemeProvider`; TanStack Query/toasts mount in the app/console group layouts, so marketing still ships none of the dashboard runtime |
| 6 | `useDocsNav()` hook | `resolveDocNav()` in `lib/content/manifest.ts` | The sidebar/pager/breadcrumb are server components; a client hook would have made three islands out of static chrome |
| 7 | `WireBoardDemo` wrapper + `useWireDemo({frozen})` | Phase-4 `WireBoard` used directly | The Phase-4 board is already source-agnostic with a server-rendered static frame that doubles as the reduced-motion frame |
| 8 | — (not in plan) | Root `app/loading.tsx` removed; `(app)` keeps its own | The root Suspense boundary made every static marketing page stream a loading shell swapped in by script — with JavaScript disabled the page showed "Loading" forever. Removing it makes the marketing HTML truly static (the e2e no-JS proof is the regression gate) |
| 9 | `gray-matter` + listed rehype/remark deps | Same, plus `github-slugger` + `unist-util-visit` | The TOC extractor must reproduce `rehype-slug`'s ids exactly (same slugger); the raw-code stash and allowlist plugins walk the tree with `visit` |
| 10 | OG images "with Signal Room palette + fonts" | Geist TTFs vendored under `assets/fonts/og/` | Satori (`next/og`) cannot read woff2; Clash Display ships woff2-only, and the SEO table already named Geist for OG rendering |

---

## What we learn

- App Router **route groups** and multiple root layouts — isolating a public surface from an authenticated one.
- **Static-first rendering** (SSG/RSC) and a disciplined **client-island** boundary — shipping almost no JavaScript for content.
- A **build-time MDX pipeline**: frontmatter validation as a Zod contract, a component map that binds content to a design system, and Shiki highlighting without a client runtime.
- Keeping a rendered docs site in **structural parity** with an upstream (MkDocs) source, and mapping its constructs (tabs, admonitions) to native components.
- **SEO as code** — `generateMetadata`, generated OG images, sitemap/robots, and JSON-LD driven off one route manifest.
- Reusing a presentational component across a **live** and a **synthetic** data source via a shared view-model (anti-corruption in practice).
- A **font/performance strategy** (preload subset, `swap`, metric-adjusted fallbacks) that eliminates CLS on a content site.
- Accessibility for content UIs — skip links, roving-tabindex tabs, `aria-live` copy feedback, and honoring `prefers-reduced-motion`.
