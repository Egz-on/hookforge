import { expect, test, type Page } from "@playwright/test";

import { THEME_STORAGE_KEY } from "@/features/theme/theme-script";

/**
 * The theme is the one piece of state that has to be correct *before* the app
 * runs. Everything below the first test is really one assertion: that the inline
 * boot script in `<head>` has already stamped `<html>` when the browser paints,
 * so a stored dark preference never shows a light frame first.
 */

declare global {
  interface Window {
    /** `data-theme` sampled in the first animation frame — i.e. before first paint. */
    __firstFrame?: { theme?: string; colorScheme: string };
    /** Every value `data-theme` has *held and left*, oldest first. */
    __themeValues?: string[];
  }
}

/**
 * Installed before any page script, so the observer is watching while the boot
 * script runs. Reading the attribute *after* load would prove nothing: a flash
 * is a wrong value that has already been corrected by the time anyone looks.
 */
async function recordFirstPaint(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__themeValues = [];

    new MutationObserver((records) => {
      for (const record of records) {
        // `oldValue`, not the live attribute. Observer callbacks are batched into
        // a microtask, so by the time one runs every target already reads its
        // settled value — sampling the target can never see the wrong frame.
        window.__themeValues?.push(record.oldValue ?? "");
      }
    }).observe(document, {
      attributes: true,
      subtree: true,
      attributeFilter: ["data-theme"],
      attributeOldValue: true,
    });

    // A rAF callback registered at document-start runs before the first paint.
    requestAnimationFrame(() => {
      window.__firstFrame = {
        theme: document.documentElement.dataset.theme,
        colorScheme: document.documentElement.style.colorScheme,
      };
    });
  });
}

/** Reports no colour preference at all, which is what Chromium cannot emulate. */
async function stubNoColourPreference(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query: string) =>
      query.includes("prefers-color-scheme")
        ? ({
            matches: false,
            media: query,
            onchange: null,
            addListener: () => {},
            removeListener: () => {},
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => false,
          } as unknown as MediaQueryList)
        : real(query);
  });
}

test.describe("the theme toggle", () => {
  test("flips data-theme and survives a reload", async ({ page }) => {
    await page.goto("/");

    const html = page.locator("html");
    const before = await html.getAttribute("data-theme");
    const after = before === "dark" ? "light" : "dark";

    // Substring match: the accessible name leads with the visible glyph
    // ("LGT: switch to light theme") to satisfy Label-in-Name.
    await page.getByRole("button", { name: new RegExp(`switch to ${after} theme`, "i") }).click();
    await expect(html).toHaveAttribute("data-theme", after);

    await page.reload();
    await expect(html).toHaveAttribute("data-theme", after);
  });

  test("a stored choice is on <html> before the first paint", async ({ page }) => {
    await recordFirstPaint(page);

    // The server always renders `light`, so choosing dark makes any flash
    // visible: a dark preference that arrives late shows one paper-white frame.
    await page.goto("/");
    await page.evaluate((key) => localStorage.setItem(key, "dark"), THEME_STORAGE_KEY);
    await page.reload();

    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    const firstFrame = await page.evaluate(() => window.__firstFrame);
    expect(firstFrame?.theme).toBe("dark");
    // Set by the same script. Without it the browser paints native widgets and
    // scrollbars light for a frame even when the tokens are already dark.
    expect(firstFrame?.colorScheme).toBe("dark");

    // Each entry is a value the attribute *left*. The first is the server's
    // `light`, which the boot script replaces before the first paint (asserted
    // above). Everything after it must be dark: a repeat is a harmless
    // re-stamp, a `light` is a frame the user could have seen.
    const values = await page.evaluate(() => window.__themeValues ?? []);
    expect(values[0]).toBe("light");
    expect(values.slice(1).filter((value) => value !== "dark")).toEqual([]);
  });
});

test.describe("with no stored choice", () => {
  /**
   * Light ("Paper") regardless of the OS — see `features/theme/theme-script.ts`.
   * A browser cannot report *absence* of a colour preference (Chromium reports
   * `light`), so a fixed default is the only honest one; the Warm Editorial
   * identity is paper-first. `system` is opt-in instead.
   */
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`and an OS preference for ${colorScheme}`, () => {
      test.use({ colorScheme });

      test("stays light, because light is the default and nothing was stored", async ({ page }) => {
        await page.goto("/");
        await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      });
    });
  }

  test.describe("and no OS preference at all", () => {
    test("stays light", async ({ page }) => {
      await stubNoColourPreference(page);

      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    });
  });
});

test.describe("with `system` explicitly chosen", () => {
  for (const [colorScheme, expected] of [
    ["light", "light"],
    ["dark", "dark"],
  ] as const) {
    test.describe(`and an OS preference for ${colorScheme}`, () => {
      test.use({ colorScheme });

      test(`resolves to ${expected}`, async ({ page }) => {
        await page.addInitScript((key) => localStorage.setItem(key, "system"), THEME_STORAGE_KEY);

        await page.goto("/");
        await expect(page.locator("html")).toHaveAttribute("data-theme", expected);
      });
    });
  }

  test("falls back to dark when the OS reports no preference", async ({ page }) => {
    await stubNoColourPreference(page);
    await page.addInitScript((key) => localStorage.setItem(key, "system"), THEME_STORAGE_KEY);

    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });
});
