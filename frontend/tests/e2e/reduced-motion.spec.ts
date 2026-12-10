import { expect, test, type Page } from "@playwright/test";

/**
 * Reduced motion is implemented as the *absence* of a rule — every animation
 * sits inside `@media (prefers-reduced-motion: no-preference)` — so the only way
 * to prove it is to read the computed style in a browser that reports the
 * preference. A unit test would be asserting a class name, which is the thing
 * that keeps being right while the CSS is wrong.
 */

/** The pulse is applied through Tailwind's `motion-safe:` variant. */
const SKELETON = '[class*="animate-pulse"]';

/** The staged entrance on the landing page; the `both` fill makes it the dangerous one. */
const ENTERING = "[data-enter]";

/**
 * `test.use({ reducedMotion })` does not reach the context on Playwright 1.61
 * here — the fixture resolves to `reduce` while the page still matches
 * `no-preference`, so a spec written that way passes for the wrong reason.
 * Emulating on the page is explicit and survives navigation.
 */
async function prefer(page: Page, reducedMotion: "reduce" | "no-preference"): Promise<void> {
  await page.emulateMedia({ reducedMotion });
}

test.describe("with reduced motion", () => {
  test("the skeleton renders static", async ({ page }) => {
    await prefer(page, "reduce");
    await page.goto("/lab");

    const skeleton = page.locator(SKELETON).first();
    await expect(skeleton).toBeAttached();
    await expect(skeleton).toHaveCSS("animation-name", "none");
  });

  test("the landing page entrance is not left mid-animation", async ({ page }) => {
    await prefer(page, "reduce");
    await page.goto("/");

    const entering = page.locator(ENTERING).first();
    await expect(entering).toHaveCSS("animation-name", "none");
    // The failure mode this guards: an `animation: none` override applied over a
    // `both`-filled keyframe strands the element on its from-state, invisible.
    await expect(entering).toHaveCSS("opacity", "1");
    await expect(entering).toBeVisible();
  });
});

/**
 * The control. Without it the specs above would still pass if the animations
 * were deleted outright, and "no motion for anyone" is not the requirement.
 */
test.describe("without a motion preference", () => {
  test("the skeleton pulses", async ({ page }) => {
    await prefer(page, "no-preference");
    await page.goto("/lab");

    await expect(page.locator(SKELETON).first()).toHaveCSS("animation-name", "pulse");
  });
});
