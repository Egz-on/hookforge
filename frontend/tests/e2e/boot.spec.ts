import { expect, test } from "@playwright/test";

/**
 * Cold boot: the three things that are only true of a real browser running a
 * real build — the console stays clean, the ink token actually reaches the
 * `<body>` background, and the display face is the one being painted rather
 * than the metric-matched fallback.
 *
 * A unit test can assert none of them: jsdom neither cascades custom properties
 * nor loads a font.
 */

/** Chrome logs a favicon 404 on any page without one; that is not a page error. */
const IGNORED_CONSOLE = [/favicon\.ico/i];

test.describe("cold boot", () => {
  test("the landing page loads with no console errors", async ({ page }) => {
    const errors: string[] = [];

    page.on("console", (message) => {
      if (message.type() !== "error") return;
      const text = message.text();
      if (!IGNORED_CONSOLE.some((pattern) => pattern.test(text))) errors.push(text);
    });
    // An uncaught exception never reaches `console`, and it is the failure this
    // spec most wants to catch: hydration throwing leaves a page that still looks fine.
    page.on("pageerror", (error) => errors.push(`${error.name}: ${error.message}`));

    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");

    expect(errors).toEqual([]);
  });

  test("the body is painted with the ink token", async ({ page }) => {
    await page.goto("/");

    const { body, token } = await page.evaluate(() => {
      // The token is read back through a throwaway element rather than from
      // `--ink` directly: `getComputedStyle` returns the *declared* text of a
      // custom property, so comparing it to a resolved `rgb()` would compare a
      // hex string to a colour. Painting it forces the same resolution the body got.
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(--ink)";
      document.body.append(probe);
      const token = getComputedStyle(probe).backgroundColor;
      probe.remove();

      return { body: getComputedStyle(document.body).backgroundColor, token };
    });

    expect(body).toBe(token);
  });

  test("the display face is loaded, not the fallback", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);

    const heading = await page.evaluate(() => {
      const h1 = document.querySelector("h1");
      if (!h1) return null;

      const style = getComputedStyle(h1);
      // The first entry is what the browser reaches for first; everything after
      // it is the FOUT stack (`… Fallback`, `system-ui`, `sans-serif`).
      const family = (style.fontFamily.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "");

      return {
        family,
        loaded: document.fonts.check(`${style.fontWeight} ${style.fontSize} "${family}"`),
      };
    });

    expect(heading).not.toBeNull();
    // `next/font` derives the family name from the export in `lib/fonts.ts`, so
    // the hash-free part is the only stable thing to match on.
    expect(heading?.family).toMatch(/fraunces/i);
    expect(heading?.family).not.toMatch(/fallback|system-ui|sans-serif/i);
    expect(heading?.loaded).toBe(true);
  });
});
