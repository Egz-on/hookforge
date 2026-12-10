# Motion plan: Warm Editorial (oxblood) redesign

Status: **done** for Parts A, B, C and E (E7 card tilt and E8 code typing stay optional and unbuilt). Done: the Warm Editorial oxblood palette in both themes, Fraunces
display face, Paper as the default theme, C1 duration tokens, and A1–A3 (palette instant, no
eased highlight, strong `--ease-out` on every overlay entrance), and A4–A9 (exits on dialogs,
alert dialogs, menus, popovers and toasts via `hf-exit-*` keyed to Radix `data-state`, with the toast
queue keeping a closed toast mounted through its exit; popover entrance from its trigger; the
sidebar width snaps and its labels fade in; the command strip names its transition; `Button` has
press feedback through `.hf-press`). Also done: the Tab-only skip link appears instantly (it used
to animate `top`). Part E (the home page) and A10 are done too: E1 intro, E2 flow line, E4 pinned
lifecycle, E5 manifesto, E6 counters + marquee, E7 spotlight + magnetic CTAs, E8 grid parallax +
drawn section rules, E9 stamp + finale. E3 is the existing wire board, which already loops a
webhook through sign → retry → deliver and pauses off-screen, on hidden tabs and under reduced
motion. Not built from E: the code-panel typing (E8) and card tilt (E7). Nothing in A, B or C is open.
C5 done (2026-11-15): `app/(app)/use-route-fade.ts` fades `#main` 0→1 over `--dur-fast` with
WAAPI from a layout effect, so no `template.tsx` and nothing remounts. Pointer navigations only
(keyboard and ⌘K navigations stay instant). No fade under reduced motion.
C4 done (2026-11-15): `changeTheme` in `features/theme/hooks/use-theme.tsx` wraps a switch in
`document.startViewTransition` and tunes the root crossfade (group, old and new) to `--dur-base`
`ease`. The colours still swap in one frame and there is no global colour transition. It's skipped
under reduced motion, without the API, for the ⌘K command (`{ instant: true }`), and when the
shown theme wouldn't change. The boot script is unchanged.
B3 done (2026-11-15): the audit entry detail enters with `starting:opacity-0` and
`starting:translate-y-1`, `transition-[opacity,translate]` at `--dur-base` `--ease-out`. Mount-only:
choosing another row while it's open swaps the content in place. Close stays instant.
B4 done (2026-11-15): line tabs share one accent indicator, a full-width bar clipped to the
active tab (the `command-strip.tsx` pattern) that slides over `--dur-base` `--ease-in-out`. It
isn't animated on first placement or on a resize, and arrow-key changes and reduced motion snap.
Without JS the per-tab border still shows. (B2's install tabs still slide on arrow keys too.)
B1 done (2026-11-15): in both reveal dialogs the secret `<code>` wipes in with `clip-path`
`inset(0 100% 0 0)` → `inset(0)` over 400ms `--ease-out` after a 120ms delay (`.hf-secret-reveal`).
A 1px accent hairline over the field's bottom border draws `scaleX` 0→1 from the left over
`--dur-slow` at the same moment (`.hf-secret-rule`). Only the value is clipped, so Copy works from
the first frame. Reduced motion gets a 200ms opacity fade in its own query. The value stays a text
node.
B5 done (2026-11-15): `<EmptyState entrance>` staggers its children (icon, title, description,
action) 40ms apart, `opacity` + `translate` 6px→0 over `--dur-slow` `--ease-out`, from
`@starting-style`, so it's mount-only. Opt-in, used only on the first-run Endpoints and API keys
pages. Filter results, chart windows, error and permission states, and tab content (which remounts
on every switch) stay still. No rule under reduced motion. The spec's stagger is uniform, which
`choreograph` rule 3 calls mechanical. Kept as specified.
C2 done (2026-11-15): the docs h2 rule moved from `border-top` to a `::before` hairline, its static
state. Inside `no-preference` + `@supports (animation-timeline: view())` it draws `scaleX` 0→1 from
the left on the `.hf-rule-reveal` range, through a named view timeline per heading. Every rule
in all 9 docs ends fully drawn at max scroll (checked at 860px and 600px viewports).
`review-animations` ran on the home page and overlays on 2026-11-13. It returned 10 findings, all
fixed: step highlight and manifesto ink moved to opacity, counters reserve width, spotlight
interpolated, magnet measures its resting box, press feedback only on pointer presses, a tighter
intro, the hero dot no longer blinks, and sidebar labels fade only after a toggle.
`emil-design-eng` ran on the home page the same day and all 8 findings were fixed: `LinkButton` gets
press feedback and pointer-only lift, never fades on hover; feature-card lift actually transitions
(was `transform`, needed `translate`); header and footer links ease their colour; theme toggle and
copy button press; "Copied ✓" crossfades through a 2px blur; install tabs share one clip-path
highlight that slides (also B2, done).
Audited at `e36af0d` on `worktree-frontend-work`, at standard effort, by reading the code (nothing
was played back). The companion brief is [`redesign-prompt.md`](redesign-prompt.md).

## Recon

- **Stack:** Next.js 16, Tailwind v4, Radix primitives (dialog, alert-dialog, dropdown, popover,
  tabs, toast), `cmdk`. No motion library is installed, and none is needed: every finding below is
  CSS, `@starting-style` (Tailwind `starting:`) or WAAPI.
- **Tokens already right:** `--ease-out` `cubic-bezier(0.23, 1, 0.32, 1)`, `--ease-in-out`
  `cubic-bezier(0.77, 0, 0.175, 1)` and `--ease-drawer` `cubic-bezier(0.32, 0.72, 0, 1)` in
  `app/globals.css:59-61`, mirrored for WAAPI in `components/ui/motion.ts`. Reduced motion is
  handled structurally: every rule sits behind `motion-safe:` or
  `prefers-reduced-motion: no-preference`, so the reduced path is the absence of a rule.
- **Missing:** there is no duration scale token. Durations are hand-typed per component (100,
  140, 150, 200, 520, 700ms).
- **Personality:** this is a crisp operations console with an expressive marketing site. Warm
  Editorial moves both toward calmer, softer motion: fades, short rises, drawn hairlines, no bounce.
- **Frequency map:**
  - **100+/day:** the ⌘K palette, palette arrow-key navigation, sidebar nav, table rows and
    filters.
  - **Tens/day:** buttons, menus, tabs, copy.
  - **Occasional:** dialogs, popovers, toasts, the bulk-replay bar, audit detail, sidebar
    collapse.
  - **Rare:** first run, empty states, the shown-once secret reveal, the marketing hero.

### Already right (leave alone)

- The live feed's one-shot status ring (`hf-ring`, `globals.css:233`). It is never looped.
- `RollingNumber` digits use a *transition*, so a value that changes mid-roll retargets
  (`globals.css:341`).
- `.hf-press` press feedback, `scale(0.97)` at 140ms `--ease-out` (`globals.css:325-338`).
- The dropdown grows from Radix's resolved transform origin (`dropdown-menu.tsx:51`).
- Toast swipe tracks the finger with the transition suppressed (`toast.tsx:92`).
- The landing page's below-the-fold reveals are scroll-driven CSS, with zero JS.

Not audited: `use-flip.ts`, `delivery-list.tsx`, `bulk-replay-bar.tsx` and `delivery-filters*`
were being edited by another session during this audit. They have since landed in `5da655a`
("bring the Stream design to the deliveries board"), so re-check them before executing A3.

## Part A: Corrective findings (ordered by leverage)

| # | Sev | Category | Location | Finding | Fix summary |
| --- | --- | --- | --- | --- | --- |
| A1 | **HIGH** | Purpose & frequency | `components/ui/command-palette.tsx:103` (inherits `dialog.tsx:82,120-121`) | The ⌘K palette is our `Dialog`, so a keyboard-opened, 100+/day surface fades and scales in for 200ms. Raycast has none, and that is correct. | Give `DialogContent` (and its overlay) an opt-out, `animated={false}`, and pass it from the palette. Open and close become instant. |
| A2 | **HIGH** | Purpose & frequency | `command-palette.tsx:206` | Arrow-key selection animates the highlight colour (`transition-colors duration-100`). The highlight lags every keystroke. | Delete `motion-safe:transition-colors motion-safe:duration-100` from the item. Selection is instant. |
| A3 | **HIGH** | Easing & duration | `dialog.tsx:82,120`, `alert-dialog.tsx:99,136`, `dropdown-menu.tsx:54`, `toast.tsx:93`, `sidebar.tsx:70`, bulk bar | Every Tailwind `transition-*` entrance runs on Tailwind's *default* curve, `cubic-bezier(0.4, 0, 0.2, 1)`, not the repo's `--ease-out`. All overlays feel soft and late. | Add `motion-safe:ease-[var(--ease-out)]` beside each entrance's duration. Better still, a shared `--motion-enter` utility (see C1) so the curve can't drift again. |
| A4 | MEDIUM | Interruptibility / spatial | `toast.tsx:84-95` | The toast eases in from the right, but on close or after a swipe it vanishes in a single frame. Exit doesn't mirror entry. | Exit through the same edge: on `data-[state=closed]`, `opacity:0; translate-x-3` over 150ms `--ease-out`. On `data-[swipe=end]`, continue from `--radix-toast-swipe-end-x` to `translateX(100%)` over 150ms. Radix Presence waits for `animationend`, so the exit is a keyframe. That's acceptable here because close is not re-triggerable mid-flight. |
| A5 | MEDIUM | Interruptibility | `dialog.tsx`, `alert-dialog.tsx`, `dropdown-menu.tsx` | Entrances exist, exits don't. Closing a dialog or menu teleports it away. | `data-[state=closed]` exit: `opacity → 0`, `scale → 0.97` over 150ms `--ease-out` (faster than the 200ms entry). Overlay opacity only. Not applied to the palette (A1). |
| A6 | MEDIUM | Physicality & origin / cohesion | `components/ui/popover.tsx:75-81` | The popover (custom time range) has no entrance at all. It's the only floating surface that pops in raw beside the animated dropdown. | Mirror the dropdown: `origin-[var(--radix-popover-content-transform-origin)]`, `motion-safe:transition-[opacity,scale] duration-150 ease-[var(--ease-out)]`, `starting:scale-95 starting:opacity-0`. |
| A7 | MEDIUM | Performance | `components/shell/sidebar.tsx:70` | Collapse animates `width` for 200ms, so the main column reflows every frame. | Make the width change instant. Instead fade the labels in after expand with `opacity` 0→1 over 150ms `--ease-out`, delay 60ms. Labels just hide on collapse. |
| A8 | MEDIUM | Performance | `components/ui/command-strip.tsx:26` | `transition-all` on the hero's install tabs. | Name the properties: `transition-[color,background-color,box-shadow] duration-150 ease`. |
| A9 | MEDIUM | Physicality | `components/ui/button.tsx:71` | `Button` has no press feedback (`.hf-press` exists but only pill controls use it). | Add `.hf-press` to the base class and drop the competing `transition-[…]` utility (`.hf-press` owns the whole transition list, per its comment). |
| A10 | LOW | Cohesion & tokens | `app/globals.css:358` | The above-the-fold entrance uses a hand-typed `cubic-bezier(0.16, 0.84, 0.44, 1)` at 0.7s. | Use `var(--ease-out)`. Marketing may keep the longer 0.6–0.7s. |

## Part B: Missed opportunities (additive)

Gated as frequency → purpose → speed → function. At most a handful.

| # | Location | Today | Purpose | Frequency | Motion |
| --- | --- | --- | --- | --- | --- |
| B1 | `features/endpoints/components/secret-reveal-dialog.tsx`, `features/api-keys/components/api-key-reveal-dialog.tsx` | The shown-once secret appears flat inside the dialog | State indication + delight | Rare | After the dialog settles (delay 120ms), the secret's field reveals left to right with `clip-path: inset(0 100% 0 0)` → `inset(0)` over 400ms `--ease-out`. A hairline under it draws in with `scaleX` 0→1 from the left, 300ms. Reduced motion is a plain 200ms opacity fade. |
| B2 | `components/ui/copy-button.tsx:47` | "Copy" swaps to "Copied ✓" in one frame | Feedback | Occasional | Crossfade the label with `opacity` plus `filter: blur(2px)` over 150ms `ease`, both directions, via a keyed span with `starting:`. |
| B3 | `app/(app)/settings/audit/audit-screen.tsx:150` | The selected entry's detail appears instantly | Preventing a jarring change | Occasional | `starting:opacity-0 starting:translate-y-1` (4px), 200ms `--ease-out`, `transition-[opacity,translate]`. |
| B4 | `components/ui/tabs.tsx:26` (line variant, alerts screen) | The active border jumps between tabs | Spatial consistency | Occasional | One indicator element positioned by WAAPI with `translateX`/`scaleX` over 200ms `--ease-in-out`. Instant when reduced. |
| B5 | `components/ui/empty-state.tsx` | Icon, title and action appear at once | Delight (first run only) | Rare | 40ms stagger of `opacity` plus `translateY(6px)` → 0 over 300ms `--ease-out`, via `starting:` and per-child `transition-delay`. |

## Part C: Redesign-driven motion (Warm Editorial)

This is new motion the visual redesign introduces. It lands with the matching redesign phase,
not before.

- **C1. Foundation tokens** (phase 3.1): add a duration scale beside the curves in
  `globals.css`: `--dur-press: 140ms`, `--dur-fast: 150ms`, `--dur-base: 200ms`,
  `--dur-slow: 300ms`, `--dur-editorial: 600ms` (marketing only). Mirror them in `motion.ts`.
  Every finding above then cites a token, not a literal.
- **C2. Hairline draw-in** (docs section rules): `scaleX(0)` → `1` from the left, scroll-driven
  through the existing `view()` mechanism, with no JS. Reduced motion shows the line already
  drawn. The landing page's version is part of Part E.
- **C3. Superseded by Part E** (the home page goes fully expressive).
- **C4. Paper-to-ink theme switch:** colours change instantly (no global colour transition,
  which repaints the whole page). On browsers that support it, a 200ms
  `document.startViewTransition` crossfade, skipped when reduced.
- **C5. Route content:** the console page body gets `opacity` 0→1 over 150ms on navigation, and
  nothing moves. It's frequent, so it stays almost invisible.

## Part E: Home page, full expressive motion

**Gate result:** the landing page (`app/(marketing)/page.tsx`: `Hero` → `HowItWorks` →
`FeatureGrid` → `SelfHostSection` → `CTABanner` → `MarketingFooter`) is **rare/first-time** and
its purpose is **explanation + delight**. Both are allowed at full budget. Durations may run
past 300ms because this is marketing and explanatory. Everything is still
transform/opacity/clip-path/stroke only, and everything works without JS.

**The thread:** one oxblood SVG path, the *flow*, behind the whole page.
`stroke-dasharray: 1; stroke-dashoffset: 1 → 0` with `pathLength="1"`, scrubbed by
`animation-timeline: scroll(root)` and `linear` easing (constant, scroll-bound). The sections
below hang off it.

| # | Section (file) | Motion | Tool | Values |
| --- | --- | --- | --- | --- |
| E1 | Intro, `hero.tsx` | Hairline draws across the page, then the serif headline rises line by line through a mask, then the subhead and CTAs follow | CSS `data-enter` | Hairline `scaleX(0→1)` 600ms `--ease-out`. Lines: wrapper `overflow:clip`, inner `translateY(100%)→0` 700ms `--ease-out`, 70ms stagger, first line starts ≤100ms (it's the LCP). Subhead and CTAs: opacity plus `translateY(8px)`, 500ms, starting at 350ms. |
| E2 | Flow line, new `flow-line.tsx` (server component, inline SVG) | Draws down the page as you scroll | CSS `scroll()` | As above. Reduced motion and unsupported browsers get a fully drawn line. |
| E3 | Hero signal, new `signal-diagram.tsx` (client island) | A pulse leaves the source, a seal stamps on, the pulse fans to 3 endpoints, one fails, then a retry arc, then success | WAAPI timeline | Pulse travel 900ms `--ease-in-out`. Seal stamp `scale(1.15→1)` plus opacity, 240ms `--ease-out`. Fail flash 200ms. Retry arc 600ms. Then a 1.6s rest and loop. Pauses off-screen (`IntersectionObserver`) and on `visibilitychange`. |
| E4 | Pinned lifecycle, `how-it-works.tsx` | Sticky stage. Scroll scrubs event → signed → delivered → retried. Copy crossfades and the diagram morphs | CSS `view()` on a tall section plus `position: sticky` | 4 ranges of 25% each. Copy: opacity plus `filter: blur(2px)` crossfade. Diagram: transform/opacity per state. |
| E5 | Ink-in manifesto, `feature-grid.tsx` heading | Words go from 20% to full ink as they cross the viewport | CSS `view()` per word | Per-word `animation-range` shifted by index, `linear`. |
| E6 | Live numbers and marquee, `self-host-section.tsx` | Stats roll in on view, event names marquee beneath | `RollingNumber` + CSS | Roll 520ms `--ease-out` (existing). Marquee `translateX(0→-50%)` 40s `linear` infinite, paused on hover, static when reduced. |
| E7 | Pointer layer, client island inside the hero | Oxblood spotlight follows the cursor over the paper grain, CTAs are magnetic, cards tilt | WAAPI / rAF-free CSS vars on the element itself | Spotlight via `transform` (not background-position) at 120ms `ease`. Magnetic pull ≤6px with spring `{ duration: 0.5, bounce: 0.2 }`. Tilt ≤3°. Only under `(hover: hover) and (pointer: fine)`. |
| E8 | Depth, all sections | Paper layers parallax, section rules draw in, code panels type their first line | CSS `view()` | Parallax `translateY` at 2 or 3 depths, at most ±40px. Rule `scaleX` 0→1. First code line `clip-path: inset(0 100% 0 0)→inset(0)` with `steps(n)`. |
| E9 | Finale, `cta-banner.tsx` + `marketing-footer.tsx` | The flow line arrives, a "200 OK" stamp lands, a giant serif wordmark rises through a mask | CSS `view()` | Stamp `scale(1.2→1)` plus opacity, 300ms `--ease-out`. Wordmark `translateY(100%)→0` across the last 30% of scroll. |

**Guardrails (each one blocks the merge):**
- **No JS:** with JS disabled the page is complete and in its final state, so the existing
  "no-JS static" constraint holds. Only E3 and E7 are client islands.
- **Reduced motion:** a calm editorial page. E2 is pre-drawn, E3 shows a static diagram in its
  success state, there's no E4 scrubbing (the states are stacked), E6 numbers are final with no
  marquee, and there's no E7 or E8 parallax. Fades of 200ms or less only.
- **Fallback:** where `animation-timeline` is unsupported, every section renders in its final
  state.
- **Performance:** loops stop off-screen and on hidden tabs. No layout-animating properties.
  Measure Lighthouse LCP, CLS and INP before E1 and after E9; no regression is allowed.
- **No motion library** unless E7's springs genuinely need one (then `motion`, with the lockfile
  regenerated in `node:22-alpine`).

## Part D: Rejected candidates

- **Table rows, filters, sidebar nav** (deliveries, endpoints, audit): rejected as tens to 100+
  per day functional data. Rows don't stagger in and filters don't animate results.
- **Charts** (`components/ui/charts/`): no line-drawing or bar-growing on load. Rejected
  because it's functional data the user is reading.
- **Skeleton → content crossfade:** rejected because the route loads many times a day and a
  fade would make every load *feel* slower than a swap.
- **Code tabs in docs** (`code-tabs.tsx`): an instant switch is correct, since readers flip
  languages repeatedly.
- **Aurora / ambient background motion on the console:** rejected as decoration on a functional
  surface. The infinite `hf-grid` drift is retired with the Signal Room hero.

## Recommended execution order

1. **A1, A2, A3** together. These are three small edits with the biggest feel change.
2. **C1** tokens, as part of the foundation commit (redesign phase 3.1).
3. **A4–A9** overlay, popover, sidebar, strip and button corrections, done during the component
   refresh (phase 3.2/3.4).
4. **C5, C4** route and theme, then **B3, B4, B2**.
5. **Part E home page** (phase 3.5): E2 flow line, then E1 intro, then E4 pinned lifecycle,
   then E3 hero signal, then E5/E6/E8, then E9 finale, then E7 pointer layer last (it's the most
   optional).
6. **B1, B5, C2** in-app delight moments (phase 3.6).
7. `review-animations` after each step.

## Decisions needed before implementing

- **Accent: decided, oxblood.** Paper uses about `#8E1B1B`, Ink about `#D2453F`. The *failed*
  status moves to a brighter signal red (about `#C8281D`) with its label, so an error never
  reads as brand colour.

- **Default theme → light (Paper).** The current default is dark, because browsers can't report
  "no preference". Editorial reads paper-first, so the plan flips it, and the dark "Ink" theme
  stays first-class. Confirm.
- **Serif display face:** Fraunces (warmer, variable optical size) or Instrument Serif (sharper,
  more contemporary). Both are on Google Fonts, so self-hosted via `next/font` with no CSP change.
