import { expect, test } from "@playwright/test";

/**
 * The landing page's Phase 5 contract: statically rendered (meaningful with
 * JavaScript off), a working copy-the-install flow, and a client-JS bill that
 * stays island-sized.
 */

test.describe("with JavaScript disabled", () => {
  // SSG proof: nothing content-bearing may be island-gated. A JS-less browser
  // must still get the headline, the install command, the features, the
  // self-host pitch, and the board's server frame.
  test.use({ javaScriptEnabled: false });

  test("the landing page is complete static HTML", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { name: /ship webhooks that actually/i })).toBeVisible();
    await expect(page.getByText("pip install ./sdks/python").first()).toBeVisible();
    await expect(page.getByText("Registry release not yet published").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "HMAC signing" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Own the wire, own the data." })).toBeVisible();
    await expect(page.getByText("docker compose --env-file .env up -d").first()).toBeVisible();
    // The wire board's server-rendered frame — present before (or without)
    // hydration. `exact` because the FeatureGrid card "Live delivery board"
    // also matches Playwright's case-insensitive substring default.
    await expect(page.getByText("LIVE DELIVERY BOARD", { exact: true })).toBeVisible();
  });
});

test.describe("the install strip", () => {
  test("copies the active package manager's command", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "clipboard permissions are chromium-only");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    await page.goto("/");

    // Scoped to the tabbed strip's own panel, because the buttons' names are
    // their labels alone since the phase-6 review — a value in an aria-label
    // was a second DOM copy of whatever was being copied, and for secrets that
    // attribute rides Sentry's click breadcrumbs off the origin. The hero
    // strip is the only tablist on the page, so its tabpanel is unambiguous.
    // The Copy button lives in the strip's header bar, a *sibling* of the
    // tabpanel — so the scope is the strip root, reached as the panel's parent.
    const panel = page.getByRole("tabpanel");
    const strip = panel.locator("..");
    await expect(panel).toContainText("pip install ./sdks/python");
    await strip.getByRole("button", { name: "Copy" }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe("pip install ./sdks/python");

    await page.getByRole("tab", { name: "npm" }).click();
    await expect(panel).toContainText("cd sdks/javascript && npm ci && npm run build && npm pack");
    await strip.getByRole("button", { name: "Copy" }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe("cd sdks/javascript && npm ci && npm run build && npm pack");
  });

  test("remembers the choice across a reload", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("tab", { name: "npm" }).click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("hf.pkgmgr"))).toBe("npm");

    await page.reload();
    await expect(page.getByRole("tab", { name: "npm" })).toHaveAttribute("aria-selected", "true");
  });
});

test.describe("the island budget", () => {
  /**
   * The landing route hydrates three islands and nothing else; the number is
   * the Next runtime plus those islands, with ~30% headroom over the measured
   * build. A jump past this is a bundle regression (something dragged the
   * dashboard's client graph onto the public page), not noise.
   */
  const SCRIPT_TRANSFER_BUDGET = 450_000;

  test("client JavaScript on / stays island-sized", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });

    const transferred = await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .filter((entry) => (entry as PerformanceResourceTiming).initiatorType === "script")
        .reduce((sum, entry) => sum + (entry as PerformanceResourceTiming).transferSize, 0),
    );

    expect(transferred).toBeGreaterThan(0);
    expect(transferred).toBeLessThan(SCRIPT_TRANSFER_BUDGET);
  });
});
