import { expect, test, type Page } from "@playwright/test";

import { SIDEBAR_COOKIE } from "@/app/(app)/sidebar-preference";

import { signIn, visit } from "./auth";

/**
 * The sidebar width is the second piece of state that has to be right *before*
 * the app runs, and the only one that is not the theme.
 *
 * It used to live in `localStorage`, which no server can read: the HTML always
 * said "expanded", and a user whose choice was "collapsed" watched the nav
 * animate shut over 200ms on every load. `hf_sidebar` is what removed that, and
 * nothing but a real browser hydrating a real build can prove it — jsdom does not
 * hydrate, so the unit suite can only assert on the markup the server produced
 * (`app/(app)/shell-root.test.tsx`).
 *
 * Both widths are the desktop ones: below `md` the nav is the 68px rail whatever
 * the preference says, so a narrow viewport would make this spec pass against the
 * bug it exists to catch. The default 1280px is comfortably above it.
 */

const RAIL = 68;
const WIDE = 236;

/** Long enough to cover the nav's own `duration-200` width transition. */
const TRANSITION_SETTLE_MS = 400;

declare global {
  interface Window {
    /** Every distinct width the nav has held, in order, sampled once per frame. */
    __navWidths?: number[];
    /** Every `class` value the nav has *left* — i.e. every React correction. */
    __navClassChanges?: string[];
  }
}

/**
 * Installed before any page script, so it is already sampling while the document
 * is still being parsed. Reading the width after load would prove nothing: a
 * flash is a wrong value that has been corrected by the time anyone looks.
 *
 * Two independent records, because either alone is escapable. The per-frame width
 * is what a user could actually have seen, including every intermediate frame of
 * a 200ms transition. The `class` mutations are what React did — an empty list
 * means the client agreed with the server's markup and never re-rendered the nav,
 * which is the property that makes the flash impossible rather than merely
 * unobserved.
 */
async function recordSidebar(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__navWidths = [];
    window.__navClassChanges = [];

    const SELECTOR = 'nav[aria-label="Main"]';

    new MutationObserver((records) => {
      for (const record of records) {
        const target = record.target as Element;
        // `oldValue`, not the live attribute: observer callbacks are batched into
        // a microtask, so by the time one runs the target already reads its
        // settled value and could never show the wrong frame.
        if (target.matches?.(SELECTOR)) window.__navClassChanges?.push(record.oldValue ?? "");
      }
    }).observe(document, {
      attributes: true,
      subtree: true,
      attributeFilter: ["class"],
      attributeOldValue: true,
    });

    // A rAF chain from document-start: the first callback runs before the first
    // paint, and every one after it before the paint it precedes. Deduplicated,
    // so the list is the sequence of widths rather than one entry per frame, and
    // stopped on a deadline so a page left open does not grow it forever.
    //
    // `checkVisibility` is not belt-and-braces. React streams the shell in and
    // parks the segment in a `<div hidden>` before moving it into the document,
    // so for a frame or two the nav exists, already carries its final width
    // class, and measures 0 because an ancestor is `display: none`. That is a
    // frame in which nothing was painted, not one in which the wrong thing was —
    // recording it would put a phantom `0` in front of every expectation here.
    const deadline = performance.now() + 5_000;
    const sample = () => {
      const nav = document.querySelector(SELECTOR);
      if (nav?.checkVisibility()) {
        const width = Math.round(nav.getBoundingClientRect().width);
        const widths = window.__navWidths;
        if (widths && widths[widths.length - 1] !== width) widths.push(width);
      }
      if (performance.now() < deadline) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

function nav(page: Page) {
  return page.getByRole("navigation", { name: "Main" });
}

test.describe("the sidebar width", () => {
  test("survives a reload", async ({ page }) => {
    await signIn(page);

    await expect(nav(page)).toHaveCSS("width", `${WIDE}px`);
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(nav(page)).toHaveCSS("width", `${RAIL}px`);

    await visit(page, "/dashboard");

    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await expect(nav(page)).toHaveCSS("width", `${RAIL}px`);
  });

  test("is never wide for a frame on a reload that collapsed it", async ({ page }) => {
    await signIn(page);
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(nav(page)).toHaveCSS("width", `${RAIL}px`);

    await recordSidebar(page);
    await visit(page, "/dashboard");
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    // The correction this spec is hunting would animate, so the samples are read
    // one transition after hydration rather than the instant it commits.
    await page.waitForTimeout(TRANSITION_SETTLE_MS);

    // One entry: the width the server rendered, held from the first frame the nav
    // existed. A flash would read `[236, …, 68]` — every frame of the animation.
    expect(await page.evaluate(() => window.__navWidths)).toEqual([RAIL]);
    // And nothing re-rendered it. This is the assertion that fails if the width
    // ever goes back to a client-only source, even on a machine too fast to paint
    // the wrong frame.
    expect(await page.evaluate(() => window.__navClassChanges)).toEqual([]);
  });

  /**
   * The mirror image, and it is not redundant: a build that ignored the cookie
   * entirely and hard-coded the rail would pass the test above.
   */
  test("is never narrow for a frame on a reload that expanded it", async ({ page }) => {
    await signIn(page);

    await recordSidebar(page);
    await visit(page, "/dashboard");
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
    await page.waitForTimeout(TRANSITION_SETTLE_MS);

    expect(await page.evaluate(() => window.__navWidths)).toEqual([WIDE]);
    expect(await page.evaluate(() => window.__navClassChanges)).toEqual([]);
  });

  /**
   * The attributes that make the mechanism work, asserted against the browser's
   * own jar rather than the string we wrote: readable by script because the
   * toggle writes it, `Path=/` because the layout that reads it is mounted under
   * every console route.
   */
  test("is stored in a script-writable, root-scoped cookie", async ({ page }) => {
    await signIn(page);
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(nav(page)).toHaveCSS("width", `${RAIL}px`);

    const cookie = (await page.context().cookies()).find(({ name }) => name === SIDEBAR_COOKIE);

    expect(cookie?.value).toBe("collapsed");
    expect(cookie?.path).toBe("/");
    expect(cookie?.httpOnly).toBe(false);
    expect(cookie?.sameSite).toBe("Lax");
  });
});
