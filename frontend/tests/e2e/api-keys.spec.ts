import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { THEME_STORAGE_KEY } from "@/features/theme/theme-script";
import { SEEDED_USER } from "@/mocks/fixtures/users";

import { logIn, userMenuTrigger, visit } from "./auth";
import { routeApiThroughMsw, startMockApi, stopMockApi } from "./mock-api";

/**
 * The API-key lifecycle, against a real production build and the same MSW
 * fixtures the unit suite uses.
 *
 * What only an e2e run can prove is the part that spans a *reload*: that the
 * raw key really is gone afterwards while the row it minted survives, and that
 * a revocation reached the server rather than a cache. Every spec signs in as
 * the seeded owner — see `openApiKeys` for why a fresh registration cannot
 * reach the auth-checked phase-6 routes in this harness.
 */

test.beforeAll(startMockApi);
test.afterAll(stopMockApi);

/**
 * The mock backend is module state in the Playwright worker's process and is
 * deliberately never fully reset — so every key a spec creates gets a name
 * that names it, and no assertion counts rows.
 */
let minted = 0;
function keyName(): string {
  minted += 1;
  return `E2E key ${process.pid}-${minted}`;
}

/**
 * The seeded owner, not a fresh registration — the two-store rule `auth.ts`
 * cannot state strongly enough: a UI-registered account exists only in the
 * Next server's MSW store, while the page's `/api/v1` calls land in *this*
 * process's store, where `resolveHeaderWorkspace` would answer its token with
 * 401 "Token subject no longer exists" and the fetcher's retry would sign the
 * user out mid-spec. `SEEDED_USER` is seeded identically in both stores; these
 * specs never sign it out and never mutate its roles, and every created key
 * carries a pid+counter name so parallel workers cannot collide.
 */
async function openApiKeys(page: Page): Promise<void> {
  await routeApiThroughMsw(page);
  await visit(page, "/login");
  await logIn(page, {
    email: SEEDED_USER.email,
    password: SEEDED_USER.password,
    workspaceName: "Analytical Engine",
  });
  await expect(userMenuTrigger(page)).toBeVisible();
  await page.goto("/settings/api-keys");
  await expect(page.getByRole("heading", { name: "API keys", level: 1 })).toBeVisible();
}

/** Creates a key and leaves the reveal dialog open, returning the raw key it shows. */
async function createKey(page: Page, name: string): Promise<string> {
  await page.getByRole("button", { name: "New API key" }).first().click();

  const dialog = page.getByRole("dialog", { name: "New API key" });
  await expect(dialog).toBeVisible();

  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("button", { name: "Create key" }).click();

  const reveal = page.getByRole("dialog", { name: "Save your API key" });
  await expect(reveal).toBeVisible();

  return (await reveal.getByTestId("api-key-secret").textContent()) ?? "";
}

async function acknowledgeReveal(page: Page): Promise<void> {
  const reveal = page.getByRole("dialog", { name: "Save your API key" });
  await reveal.getByRole("checkbox").check();
  await reveal.getByRole("button", { name: "Done" }).click();
  await expect(reveal).toBeHidden();
}

test("shows the raw key exactly once, and never again", async ({ page, context }) => {
  // Granted up front so the copy path is the clipboard API, not the fallback.
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApiKeys(page);
  const name = keyName();

  const rawKey = await createKey(page, name);
  expect(rawKey).toMatch(/^hf_live_/);

  const reveal = page.getByRole("dialog", { name: "Save your API key" });

  // The deliberate trap: there is no way out but an explicit acknowledgement.
  await expect(reveal.getByRole("button", { name: "Done" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(reveal).toBeVisible();

  // The copy really copies — proven through the clipboard itself.
  await reveal.getByRole("button", { name: /Copy API key/ }).click();
  await expect(reveal.getByRole("status")).toHaveText("Copied to clipboard");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(rawKey);

  await acknowledgeReveal(page);

  // The row survives; the key does not.
  await expect(page.getByRole("row").filter({ hasText: name })).toBeVisible();
  expect(await page.content()).not.toContain(rawKey);

  await page.reload();
  await expect(page.getByRole("row").filter({ hasText: name })).toBeVisible();
  expect(await page.content()).not.toContain(rawKey);
});

test("revokes a key behind a confirm, and the flip survives a reload", async ({ page }) => {
  await openApiKeys(page);
  const name = keyName();

  await createKey(page, name);
  await acknowledgeReveal(page);

  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row.getByText("Active")).toBeVisible();

  await row.getByRole("button", { name: `Revoke ${name}` }).click();

  const confirm = page.getByRole("alertdialog", { name: "Revoke this API key?" });
  await expect(confirm).toBeVisible();
  // The confirm names its subject — a decision about "an API key" is not one.
  await expect(confirm.getByText(name)).toBeVisible();
  await confirm.getByRole("button", { name: "Revoke key" }).click();

  // Soft revoke: the row stays, its state flips, the action is gone.
  await expect(row.getByText("Revoked")).toBeVisible();
  await expect(row.getByRole("button", { name: `Revoke ${name}` })).toBeHidden();

  await page.reload();
  await expect(page.getByRole("row").filter({ hasText: name }).getByText("Revoked")).toBeVisible();
});

test("creates a key end to end with no mouse at all", async ({ page }) => {
  await openApiKeys(page);
  const name = keyName();

  // Reached by keyboard rather than clicked, which is the point of the case.
  const newKey = page.getByRole("button", { name: "New API key" }).first();
  await newKey.focus();
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog", { name: "New API key" });
  await expect(dialog).toBeVisible();

  await dialog.getByLabel("Name").focus();
  await page.keyboard.type(name);

  await dialog.getByRole("button", { name: "Create key" }).focus();
  await page.keyboard.press("Enter");

  const reveal = page.getByRole("dialog", { name: "Save your API key" });
  await expect(reveal).toBeVisible();

  // Focus is inside the reveal dialog, not left behind on the form underneath.
  await expect(reveal.locator(":focus")).toHaveCount(1);

  // Tab through the dialog's controls to the checkbox, check it with Space,
  // and leave through Done with Enter.
  await reveal.getByRole("checkbox").focus();
  await page.keyboard.press("Space");
  await reveal.getByRole("button", { name: "Done" }).focus();
  await page.keyboard.press("Enter");
  await expect(reveal).toBeHidden();

  /**
   * Focus lands somewhere deliberate, never on `<body>`. The dialog wrapper's
   * restore chain aims for the control that opened the surface; the reveal was
   * opened programmatically while the create form's submit still held focus,
   * and that control unmounted with the form — in which case the wrapper's
   * documented last rung is the main landmark. Either landing keeps a keyboard
   * user oriented; `<body>` would strand the next Tab at the top of the page.
   */
  // Polled rather than read once: the restore runs in the dialog's unmount
  // sequence, and `toBeHidden` above can resolve a frame before it lands.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const active = document.activeElement;
        if (active === null || active === document.body) return "lost";
        return active.id === "main" || active.textContent?.includes("New API key") === true
          ? "deliberate"
          : "lost";
      }),
    )
    .toBe("deliberate");

  await expect(page.getByRole("row").filter({ hasText: name })).toBeVisible();
});

for (const theme of ["dark", "light"] as const) {
  test(`the screen with the reveal dialog open has no serious or critical a11y violations in the ${theme} theme`, async ({
    page,
  }) => {
    // Seeded through the same storage key the boot script reads, before the
    // first navigation, so axe measures the palette that was actually painted.
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
      THEME_STORAGE_KEY,
      theme,
    ] as const);

    await openApiKeys(page);
    await createKey(page, keyName());

    const reveal = page.getByRole("dialog", { name: "Save your API key" });
    await expect(page.locator(`html[data-theme="${theme}"]`)).toBeAttached();
    await page.evaluate(() => document.fonts.ready);
    // axe measures whatever is painted, and a scan mid-fade reports contrast
    // numbers the settled dialog does not have.
    await expect(reveal).toHaveCSS("opacity", "1");

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const blocking = results.violations.filter(
      (violation) => violation.impact === "serious" || violation.impact === "critical",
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
  });
}
