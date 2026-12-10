import { expect, test, type Page } from "@playwright/test";

import { signIn } from "./auth";

/**
 * The ⌘K palette, driven by the keyboard only.
 *
 * `components/ui/command-palette.test.tsx` already proves the render half in
 * jsdom. What it cannot prove is the half that only exists in a browser: a
 * document-level `keydown` listener competing with the browser's own ⌘K, and a
 * focus restore that has to survive a Radix portal unmounting the element the
 * caret was in.
 */

/**
 * The chord the app listens for is decided in the *page* — `command-palette-host`
 * reads `navigator.platform` — so these two agree only because Playwright's
 * Chromium runs on this machine: `process.platform` here is the same OS the page
 * reports there. Against a remote or containerised browser the modifier would
 * have to be read back out of the page instead of assumed here.
 */
const MODIFIER = process.platform === "darwin" ? "Meta" : "Control";

/**
 * The chord is retried, and that is a statement about the app rather than a
 * flake patch: `CommandPaletteHost` installs its listener in an effect, which
 * React flushes after the paint that put the shell on screen. There is no DOM
 * signal for "the document is listening now", so a chord that arrives in that gap
 * is simply lost — exactly as it would be for a user fast enough to press it.
 * What the assertion is worth checking is that the shortcut works, not that it
 * works in the first eight milliseconds of the console's life.
 */
async function pressChord(page: Page): Promise<void> {
  await expect(async () => {
    await page.keyboard.press(`${MODIFIER}+k`);
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 5_000 });
}

test.describe("the command palette", () => {
  test("opens on the shortcut with the caret already in the search field", async ({ page }) => {
    await signIn(page);

    await pressChord(page);

    // Radix would otherwise land focus on the first tabbable node, which is the
    // close button — the palette would open and swallow the next keystroke.
    await expect(page.getByRole("combobox")).toBeFocused();
  });

  test("filters the list as the query is typed", async ({ page }) => {
    await signIn(page);
    await pressChord(page);

    // Every command the shell registers, before anything is typed: the five
    // nav destinations (Alerts joined in Phase 4), Phase 6's three settings
    // sections (this owner holds every capability, so all three appear),
    // Phase 3's two create actions, the theme, and the way out.
    await expect(page.getByRole("option", { name: "Add workspace", exact: true })).toBeVisible();
    await expect(page.getByRole("option", { name: "New endpoint", exact: true })).toBeVisible();
    await expect(page.getByRole("option", { name: "Send test event", exact: true })).toBeVisible();

    await page.keyboard.type("deliv");

    // cmdk marks non-matching items `hidden`, so a stale row would still be
    // counted here if the filter had silently stopped applying.
    await expect(page.getByRole("option")).toHaveCount(1);
    await expect(page.getByRole("option")).toHaveText("Go to Deliveries");
  });

  test("closes on Escape and hands focus back to the trigger", async ({ page }) => {
    await signIn(page);

    // Focused first, and that is the point of the test rather than a setup
    // detail: the palette records whatever had focus when it opened, because a
    // ⌘K pressed from anywhere in the app has no Radix trigger to restore to and
    // Radix's own restore would drop focus on `<body>`.
    const trigger = page.getByRole("button", { name: "Search" });
    await trigger.focus();

    await pressChord(page);
    await page.keyboard.press("Escape");

    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});
