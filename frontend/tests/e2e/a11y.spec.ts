import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { THEME_STORAGE_KEY } from "@/features/theme/theme-script";
import { ENDPOINT_IDS } from "@/mocks/fixtures/endpoints";
import { seedDeadLetterRow } from "@/mocks/fixtures/deliveries";

import { signIn } from "./auth";
import { routeApiThroughMsw, startMockApi, stopMockApi } from "./mock-api";

/**
 * The a11y sweep that the jsdom suite cannot be.
 *
 * `tests/a11y.ts` disables `color-contrast` because jsdom has no layout and no
 * paint, which makes contrast unmeasurable there — and contrast is the rule the
 * two-theme token set is most likely to break. Here it is left on, and every
 * route is swept in both themes, because a token that reads on the ink is not
 * necessarily a token that reads on white.
 */

/**
 * Every route a visitor can reach without a session. Phase 2 added the two auth
 * screens, which are the app's densest use of the form tokens — a label, a help
 * line, an error line and a disabled state, all on one panel. Phase 5 adds the
 * public content surface: the docs shell (sidebar/TOC/tabs/code), the densest
 * MDX page, and an SDK page.
 */
const ROUTES = [
  "/",
  "/lab",
  "/login",
  "/register",
  "/docs",
  "/docs/quickstart",
  "/sdks/python",
] as const;
const THEMES = ["dark", "light"] as const;

/** WCAG 2.1 AA, the level the phase plan commits to. */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/**
 * Anything below `serious` is advisory (`best-practice` rules, mostly) and would
 * make this a linter for opinions rather than a gate on broken pages.
 */
const BLOCKING = new Set(["serious", "critical"]);

test.beforeAll(startMockApi);
test.afterAll(stopMockApi);

/**
 * Seeded through the same storage key the boot script reads, so the page is
 * already in the right theme at first paint — no toggling, no re-render, and axe
 * measures the palette that was actually painted. Both calls have to happen
 * before the first navigation, which is why they are split out of the sweep: the
 * authenticated cases navigate several times before the page under test exists.
 */
async function seedTheme(page: Page, theme: string): Promise<void> {
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
    THEME_STORAGE_KEY,
    theme,
  ] as const);

  await routeApiThroughMsw(page);
}

async function painted(page: Page, theme: string): Promise<void> {
  await expect(page.locator(`html[data-theme="${theme}"]`)).toBeAttached();
  /**
   * A client-side navigation commits before Next applies the new route's
   * metadata, and there is a frame in between where `document.title` is empty —
   * which axe reports as a `serious` `document-title` violation against a page
   * that is about to have one. Waiting for any non-empty title closes that
   * window without asserting *which* title, which is `boot.spec.ts`'s subject.
   */
  await expect(page).toHaveTitle(/\S/);
  // Fonts change glyph widths, which changes what overlaps and what wraps.
  await page.evaluate(() => document.fonts.ready);
  /**
   * The staged entrances (`[data-enter]`) fade opacity in, and axe folds an
   * ancestor's transient opacity into its contrast math — a scan that lands
   * mid-animation reports 4.1:1 on text that settles at 4.6:1. Wait for every
   * *finite, clock-driven* animation: the infinite ones (blink, caret, grid)
   * never finish, and the scroll-driven reveals have no clock to wait on.
   */
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => {
          if (!(animation.timeline instanceof DocumentTimeline)) return false;
          const timing = animation.effect?.getTiming();
          return timing !== undefined && timing.iterations !== Infinity;
        })
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
}

async function settle(page: Page, theme: string): Promise<void> {
  await painted(page, theme);
  // Public routes do go quiet, and `/lab` needs it: its fixtures arrive through
  // MSW after first paint, so axe would otherwise measure a page of skeletons.
  await page.waitForLoadState("networkidle");
}

/**
 * The console cannot wait for `networkidle`, and the reason is worth recording
 * rather than rediscovering: the sidebar links to `/analytics` and `/settings`,
 * which are later phases and have no page, so Next prefetches RSC payloads that
 * answer 404 — and Chromium never reports those responses as finished. The page
 * is permanently "loading" to Playwright.
 *
 * Waiting for the shell's own chrome is both faster and a truer signal: `signIn`
 * has already waited for the dashboard URL, so the avatar being on screen means
 * the session state reached the top bar.
 */
async function settleConsole(page: Page, theme: string): Promise<void> {
  await painted(page, theme);
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
}

async function openThemed(page: Page, route: string, theme: string): Promise<void> {
  await seedTheme(page, theme);
  await page.goto(route);
  await settle(page, theme);
}

/**
 * Runs axe and fails with the violations as the message, rather than with a bare
 * count: an a11y failure is only actionable if the report names the node and the
 * rule, and a CI log is the only place anyone will read it.
 */
async function expectNoBlockingViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact && BLOCKING.has(violation.impact),
  );

  const report = blocking
    .map(
      (violation) =>
        `${violation.id} (${violation.impact}): ${violation.help}\n  ${violation.nodes
          .map((node) => `${node.target.join(" ")} — ${node.failureSummary ?? ""}`)
          .join("\n  ")}`,
    )
    .join("\n\n");

  expect(report, report).toBe("");
}

for (const route of ROUTES) {
  for (const theme of THEMES) {
    test(`${route} has no serious or critical a11y violations in the ${theme} theme`, async ({
      page,
    }) => {
      await openThemed(page, route, theme);

      await expectNoBlockingViolations(page);
    });
  }
}

/**
 * The console itself, which needs a session before it exists at all. It is swept
 * separately rather than added to `ROUTES` because getting there is three
 * navigations, and the theme has to be seeded before the first of them.
 *
 * The open palette is swept as its own case for the reason any modal is: Radix
 * hides the rest of the document from assistive tech while it is up, so the tree
 * axe walks then is a different tree, and the one the user is actually in.
 */
for (const theme of THEMES) {
  test(`the dashboard has no serious or critical a11y violations in the ${theme} theme`, async ({
    page,
  }) => {
    await seedTheme(page, theme);
    await signIn(page);
    await settleConsole(page, theme);

    await expectNoBlockingViolations(page);
  });

  /**
   * The Phase 3 surfaces, swept behind the session they need.
   *
   * `/endpoints` is the densest form in the app — a token field, a JSON editor,
   * a table and two dialogs — and `/deliveries` is the densest use of the status
   * tokens, five pills on their own tint. Both are exactly where a contrast
   * regression would land, and contrast is the rule jsdom cannot measure.
   *
   * The detail routes are reached by clicking rather than by URL, because their
   * ids are fixture-owned and a hard-coded one would rot the day the fixtures do.
   */
  test(`the endpoints console has no serious or critical a11y violations in the ${theme} theme`, async ({
    page,
  }) => {
    await seedTheme(page, theme);
    await signIn(page);
    await page.goto("/endpoints");
    await painted(page, theme);
    await expect(page.getByRole("heading", { name: "Endpoints", level: 1 })).toBeVisible();
    await expect(page.getByRole("table", { name: "Registered endpoints" })).toBeVisible();

    await expectNoBlockingViolations(page);
  });

  test(`the endpoint detail has no serious or critical a11y violations in the ${theme} theme`, async ({
    page,
  }) => {
    await seedTheme(page, theme);
    await signIn(page);
    await page.goto("/endpoints");
    await painted(page, theme);

    await page.getByRole("link", { name: "https://" }).first().click();
    await expect(page.getByRole("region", { name: "Endpoint settings" })).toBeVisible();

    await expectNoBlockingViolations(page);
  });

  test(`the deliveries board has no serious or critical a11y violations in the ${theme} theme`, async ({
    page,
  }) => {
    await seedTheme(page, theme);
    await signIn(page);
    await page.goto("/deliveries");
    await painted(page, theme);
    await expect(page.getByRole("table", { name: "Deliveries" })).toBeVisible();

    await expectNoBlockingViolations(page);
  });

  test(`the delivery detail has no serious or critical a11y violations in the ${theme} theme`, async ({
    page,
  }) => {
    await seedTheme(page, theme);
    await signIn(page);
    await page.goto("/deliveries");
    await painted(page, theme);

    // The dead-lettered fixture, because it is the one with a real attempt log
    // behind it — and the timeline is half of what this route renders.
    await page.getByRole("link", { name: "a41f7d06" }).click();
    await expect(page.getByRole("region", { name: "Attempts" })).toBeVisible();
    // The disclosure open, so the `<pre>` is in the tree axe walks.
    await page.getByText("Response body").first().click();

    await expectNoBlockingViolations(page);
  });

  /**
   * The Phase 4 surfaces. `/analytics` is the densest numeric page (chart SVGs,
   * tabular-nums axes, the table fallbacks) and `/alerts` is a second dense
   * form plus two status pills on their own tints — both exactly where a
   * palette regression would land. The dashboard sweep above already covers
   * the live board, whose reduced-motion and streamed states are swept by
   * `live-board.spec.ts` and the jsdom suite.
   */
  test(`the analytics page has no serious or critical a11y violations in the ${theme} theme`, async ({
    page,
  }) => {
    // The fixture completions live on a fixed calendar day outside the default
    // 24h window; the charts (this sweep's whole subject) need rows completed
    // *now* or the page correctly renders its empty state instead.
    seedDeadLetterRow(ENDPOINT_IDS.orders);
    await seedTheme(page, theme);
    await signIn(page);
    await page.goto("/analytics");
    await painted(page, theme);
    await expect(page.getByRole("img", { name: "Delivery volume by outcome" })).toBeVisible();

    await expectNoBlockingViolations(page);
  });

  test(`the alerts page has no serious or critical a11y violations in the ${theme} theme`, async ({
    page,
  }) => {
    await seedTheme(page, theme);
    await signIn(page);
    await page.goto("/alerts");
    await painted(page, theme);
    await expect(page.getByRole("table", { name: "Alert rules" })).toBeVisible();

    await expectNoBlockingViolations(page);
  });

  /**
   * The one-time secret dialog, swept as its own case for the reason any modal
   * is: Radix hides the rest of the document from assistive tech while it is up,
   * so the tree axe walks then is a different one — and this is the dialog a user
   * cannot leave until they have read it.
   */
  test(`the secret reveal dialog has no serious or critical a11y violations in the ${theme} theme`, async ({
    page,
  }) => {
    await seedTheme(page, theme);
    await signIn(page);
    await page.goto("/endpoints");
    await painted(page, theme);

    await page.getByRole("button", { name: "New endpoint" }).first().click();
    const form = page.getByRole("dialog", { name: "New endpoint" });
    await form.getByLabel("Endpoint URL").fill(`https://a11y-${process.pid}-${theme}.example/hook`);
    await form.getByLabel("Event types").fill("order.created");
    await form.getByLabel("Event types").press("Enter");
    await form.getByRole("button", { name: "Create endpoint" }).click();

    const reveal = page.getByRole("dialog", { name: "Save your signing secret" });
    await expect(reveal).toBeVisible();
    await expect(reveal).toHaveCSS("opacity", "1");

    await expectNoBlockingViolations(page);
  });

  test(`the open command palette has no serious or critical a11y violations in the ${theme} theme`, async ({
    page,
  }) => {
    await seedTheme(page, theme);
    await signIn(page);
    await settleConsole(page, theme);

    // Clicked rather than opened with ⌘K: how it opens is
    // `command-palette.spec.ts`'s subject, and a pointer gets it up here without
    // this spec having to know which keyboard the run is on.
    await page.getByRole("button", { name: "Search" }).click();

    const palette = page.getByRole("dialog");
    await expect(palette).toBeVisible();
    // Visible is not the same as settled. The dialog fades in over 200ms and axe
    // measures whatever is painted, so a group heading sampled at 70% opacity
    // reports the *blend* against the ink — a contrast failure that is gone a
    // frame later and belongs to no token.
    await expect(palette).toHaveCSS("opacity", "1");

    await expectNoBlockingViolations(page);
  });
}
