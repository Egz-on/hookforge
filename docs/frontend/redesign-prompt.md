# Hookforge redesign prompt: "Warm Editorial" (oxblood) + motion system

Redesign the entire Hookforge frontend (`frontend/`) with a new visual identity, "Warm Editorial",
and a cohesive motion system. Work ONLY in the `frontend-work` worktree (branch
`worktree-frontend-work`). Do not touch the main checkout or its dev server on :3000. Preview with
a separate dev server on another port.

## Visual direction: Warm Editorial

This replaces "Signal Room" (near-black `#0b0e14`, cyan `#22d3ee`, Clash Display) entirely.

- **Mood:** calm, premium, print-inspired, like a well-set technical book (Stripe Press). It feels
  confident without trying to be loud.
- **Light theme ("Paper"), now the default:** a warm paper base around `#F6F1E9`, slightly raised
  card surfaces, warm-grey hairlines, near-black warm ink around `#14110F` for text.
- **Dark theme ("Ink"):** deep warm ink base (not blue-black), cream text, the same hairline
  language. Both themes are first-class.
- **Accent: deep oxblood red.** On paper, around `#8E1B1B` for fills, CTAs, focus, the live
  indicator, drawn lines and key highlights. In the Ink theme, lift it to a warm crimson around
  `#D2453F`, because a dark red disappears on a dark background. Each theme has its own
  `--accent`, `--accent-ink` (text on an accent fill, which is cream) and `--accent-text`, every
  one measured to 4.5:1 on its surface. Keep the token-pair system. Oxblood is the brand's *flow*
  colour: the line a webhook travels along, the thread through every page.
- **Status colours:** retune success / pending / retrying / failed to sit in the warm palette
  (muted greens, ink blues, ochre). **Failed must not read as the brand colour.** Make it a
  brighter, more saturated signal red (around `#C8281D` on paper) so it's distinct from oxblood
  by value and saturation. Always pair it with its label and icon, and never use `--accent` to
  mean an error. Keep the `--status-*` and `--status-*-text` pairs and AA contrast in both themes.
- **Type:** a serif display face for headings (e.g. Fraunces or Instrument Serif, self-hosted
  via `next/font`) replacing Clash Display. Geist stays for UI and body, and JetBrains Mono stays
  for payloads, IDs and code. Use generous display sizes on marketing, restrained sizes in the
  console. Use tabular numerals for metrics.
- **Shape and depth:** hairline rules and borders over shadows. Small radii (4–8px) on console
  components, and pill buttons for primary CTAs. Barely-there shadows, warm-tinted, never grey.
- **Texture:** optionally a very subtle paper grain on marketing surfaces only (CSS or SVG, no
  image weight, off in the console).
- **Layout:** editorial grid on marketing and docs: wide margins, measured line length
  (~66ch), section numbers, pull-quote treatment for key claims. The console stays dense and
  functional, with warm tokens and the same hairline language.

## Home page: full expressive motion

The landing page (`app/(marketing)/page.tsx` and `components/marketing/*`) is the one place where
motion goes all the way. Visitors see it rarely, often once, and it has to *show* how webhook
delivery works, so it gets the whole delight and explanation budget. Docs, auth and the console
stay restrained under the rules below. The landing page tells one continuous story: **a single
oxblood line, the flow, that a webhook travels along from the first pixel to the footer.**

1. **Intro (on load, at most about 900ms, never blocks input).** A hairline draws across the
   page, left to right. The serif headline rises line by line through a mask
   (`clip-path` + `translateY(100%)` → 0), staggered 70ms. The subhead and CTAs follow. The
   headline is the LCP element, so its reveal starts within 100ms and finishes by about 700ms.
2. **The flow line.** An SVG path in oxblood runs down the whole page behind the sections. Its
   `stroke-dashoffset` is scrubbed by scroll (`animation-timeline: scroll()`), so the line draws
   as you read and connects every section like a thread.
3. **Hero signal.** A pulse of light (a short dash on the path) leaves a "source" node, gets
   signed (a small seal stamps in), travels to three endpoint nodes, and fans out. One endpoint
   fails, then retries with a visible backoff arc, then succeeds. It loops slowly, and pauses
   when off-screen and when the tab is hidden.
4. **Pinned "how it works".** A sticky stage. Scrolling scrubs a webhook's lifecycle through
   four states: event → signed → delivered → retried. The copy on the left swaps per state with a
   blur-masked crossfade, and the diagram on the right morphs. CSS scroll-driven animation first.
5. **Words that ink in.** The key manifesto line highlights word by word as it scrolls through
   the viewport (opacity 0.2 → 1 per word, through `view()` ranges).
6. **Live numbers.** Throughput and latency figures roll into place (`RollingNumber`) when they
   enter view, then tick gently. Event-type names scroll in a linear marquee beneath. The marquee
   pauses on hover and is static when reduced.
7. **Pointer layer (fine pointers only).** A soft oxblood spotlight follows the cursor across the
   hero's paper grain. CTAs are magnetic (spring `{ duration: 0.5, bounce: 0.2 }`, pull of 6px or
   less). Cards tilt at most 3°.
8. **Depth.** Paper layers parallax at 2–3 speeds (translate only), and section rules draw in.
   Code panels type their first line, then reveal the rest.
9. **Finale.** The footer's giant serif "Hookforge" wordmark rises through a mask as the flow
   line arrives and ends in a final "200 OK" stamp.

Guardrails that still apply on the home page:
- **No JS, no problem:** the page must be fully readable and in its final state without JS. Use
  CSS scroll-driven and `@starting-style` first. JS islands only for the pointer layer, the hero
  signal loop and the magnetic CTAs.
- **Reduced motion:** a calm static editorial page. The flow line is pre-drawn, the numbers are
  final, no parallax, no pointer effects, no loops. Fades of 200ms or less only.
- **Performance:** `transform` / `opacity` / `clip-path` / `stroke-dashoffset` only. No
  layout-animating properties. Loops stop off-screen (`IntersectionObserver` or `view()`) and on
  `visibilitychange`. Hold LCP, CLS and INP at today's budget (check with Lighthouse before and
  after).
- **Browser fallback:** where `animation-timeline` is unsupported (e.g. Firefox), sections render
  in their final state. Nothing waits on an animation to become visible.
- **Library:** CSS and WAAPI first. Add `motion` only if the pointer springs genuinely need it,
  and regenerate the lockfile in `node:22-alpine`.

## Process (follow in order, don't skip)

1. Run **/find-animation-opportunities** across marketing, docs, auth, dashboard, deliveries,
   endpoints, alert rules, members, API keys and settings. Report what to animate AND what to
   reject.
2. Run **/improve-animations** and write the roadmap to `docs/frontend/motion-plan.md`.
   **Wait for my OK before implementing.**
3. Implement phase by phase, one commit per phase:
   1. **Foundation:** swap the "Signal Room" tokens in `app/globals.css` for the Warm Editorial
      palette (both themes), add the serif display font, flip the default theme to light, and
      extend the existing motion tokens (`--ease-out`, `--ease-in-out`, `--ease-drawer`,
      `components/ui/motion.ts`) with a duration scale. Don't fork them.
   2. **Visual refresh:** typography scale, spacing, surfaces, borders, every component in
      `components/ui`, the shell (sidebar, top bar, command strip), charts restyled to the warm
      palette.
   3. **Page and route transitions, plus staggered entrances** (/choreograph).
   4. **Components** (/animate): buttons, inputs, dialogs, popovers, dropdowns, toasts, tabs and
      their indicator, accordions, badges, skeleton to content, copy-button feedback.
   5. **Home page:** the full expressive landing described in "Home page: full expressive
      motion" above, built section by section (intro, flow line, hero signal, pinned
      lifecycle, ink-in words, live numbers, pointer layer, depth, finale).
   6. **Hero moments in the app:** onboarding, empty states, success states, replay-delivery
      confirmation, the live "Stream" activity feed.
4. After each phase run **/review-animations** and fix every blocker before moving on.

## Motion rules (non-negotiable)

- Gate every animation: frequency tier and a named purpose. Rich motion only for rare or
  first-time moments (the home page is the deliberate exception, under its own guardrails). Near-zero motion for table rows, filters, keyboard-driven actions, command
  palette, list navigation.
- The editorial motion vocabulary is soft fades, short rises (4–12px), hairlines that draw in
  with `clip-path` or `scaleX`, and text that reveals line by line. Use no bounce outside gestures.
- `transform` and `opacity` only (plus `clip-path`). No `scale(0)`. No `transition: all`. No
  `ease-in` on UI.
- Curves: ease-out `cubic-bezier(0.23, 1, 0.32, 1)`, on-screen movement
  `cubic-bezier(0.77, 0, 0.175, 1)`. Springs only for gestures, with bounce 0.1–0.3.
- UI durations under 300ms. Stagger 30–80ms. Use transitions, not keyframes, for anything
  triggerable twice in a second.
- Every animation ships with `prefers-reduced-motion` (gentler, not zero) and
  `@media (hover: hover) and (pointer: fine)` gating.
- Cheapest tool first: CSS, then `@starting-style`, then WAAPI, then Motion, and only if needed.
  Check `package.json` before adding a dependency.

## Constraints from this codebase

- Tokens live only in `app/globals.css`, and components never hard-code a hex.
- Scroll reveal uses CSS `animation-timeline: view()`, not IntersectionObserver. An
  `overflow: hidden` ancestor silently breaks it.
- The realtime gate must keep the React tree shape stable (no remount).
- The no-JS static marketing pages must stay readable without JS.
- `IntlProvider` stays a client component.
- Don't break the RBAC UI, the MSW mock mode, the Playwright e2e, Storybook stories or the
  docs-to-mkdocs parity test.

## Done means

- `npm run lint`, typecheck, vitest and the e2e suites are no worse than before (9 failing
  vitest files and 1 lint error already exist on main; don't add to them).
- You verified each screen in the browser at desktop and mobile width, in light and dark, and
  with reduced motion on.
- The final report lists what animates, what deliberately doesn't, and what needs a feel-check
  (play it at 2–5×, frame by frame).
