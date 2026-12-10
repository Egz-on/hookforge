import { expect, test, type Page } from "@playwright/test";

import { signIn } from "./auth";
import { routeApiThroughMsw, startMockApi, stopMockApi } from "./mock-api";

/**
 * The endpoint lifecycle, against a real production build and the same MSW
 * fixtures the unit suite uses.
 *
 * What only an e2e run can prove is the part that spans a *reload*: that the
 * signing secret really is gone afterwards, and that an edit really did reach
 * the server rather than a cache. Everything else here is corroboration.
 */

test.beforeAll(startMockApi);
test.afterAll(stopMockApi);

/**
 * The mock backend is module state in the Playwright worker's process and is
 * deliberately never reset — that is what makes token rotation observable at all
 * (`auth.ts` says so). So every endpoint a spec creates gets a URL that names it,
 * and no assertion counts rows.
 */
let minted = 0;
function endpointUrl(): string {
  minted += 1;
  return `https://e2e-${process.pid}-${minted}.example/hooks`;
}

async function openEndpoints(page: Page): Promise<void> {
  await routeApiThroughMsw(page);
  await signIn(page);
  await page.goto("/endpoints");
  await expect(page.getByRole("heading", { name: "Endpoints", level: 1 })).toBeVisible();
}

async function createEndpoint(page: Page, url: string, eventType = "order.created"): Promise<void> {
  await page.getByRole("button", { name: "New endpoint" }).first().click();

  const dialog = page.getByRole("dialog", { name: "New endpoint" });
  await expect(dialog).toBeVisible();

  await dialog.getByLabel("Endpoint URL").fill(url);
  await dialog.getByLabel("Event types").fill(eventType);
  await dialog.getByLabel("Event types").press("Enter");
  await dialog.getByRole("button", { name: "Create endpoint" }).click();
}

test("shows the signing secret exactly once, and never again", async ({ page }) => {
  await openEndpoints(page);
  const url = endpointUrl();

  await createEndpoint(page, url);

  const reveal = page.getByRole("dialog", { name: "Save your signing secret" });
  await expect(reveal).toBeVisible();

  const secret = (await reveal.getByTestId("endpoint-secret").textContent()) ?? "";
  expect(secret).toMatch(/^whsec_/);

  // The deliberate trap: there is no way out but an explicit acknowledgement.
  await expect(reveal.getByRole("button", { name: "Done" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(reveal).toBeVisible();

  await reveal.getByRole("checkbox").check();
  await reveal.getByRole("button", { name: "Done" }).click();
  await expect(reveal).toBeHidden();

  // The endpoint survives; the secret does not.
  await expect(page.getByRole("link", { name: url, exact: true })).toBeVisible();
  expect(await page.content()).not.toContain(secret);

  await page.reload();
  await expect(page.getByRole("link", { name: url, exact: true })).toBeVisible();
  expect(await page.content()).not.toContain(secret);

  // …including on the detail screen, which is where somebody would look for it.
  await page.getByRole("link", { name: url, exact: true }).click();
  await expect(page.getByRole("heading", { name: url })).toBeVisible();
  expect(await page.content()).not.toContain(secret);
  await expect(page.getByText(/does not return it/)).toBeVisible();
});

test("persists edited subscriptions across a reload", async ({ page }) => {
  await openEndpoints(page);
  const url = endpointUrl();

  await createEndpoint(page, url);
  await page
    .getByRole("dialog", { name: "Save your signing secret" })
    .getByRole("checkbox")
    .check();
  await page.getByRole("button", { name: "Done" }).click();

  await page.getByRole("link", { name: url, exact: true }).click();
  await expect(page.getByRole("heading", { name: url })).toBeVisible();

  const editor = page.getByLabel("Event types");
  await editor.fill("invoice.paid");
  await editor.press("Enter");
  await page.getByRole("button", { name: "Save changes" }).click();

  // The toast, not its live-region twin: `Toast` announces through both, so a
  // bare text match resolves to two nodes.
  await expect(page.getByText("Success: Endpoint saved", { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("listitem").filter({ hasText: "invoice.paid" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "order.created" })).toBeVisible();
});

test("maps the server's SSRF refusal onto the URL field", async ({ page }) => {
  await openEndpoints(page);

  await createEndpoint(page, "http://localhost:3000/hook");

  // No secret dialog, because nothing was created — and the message lands on the
  // field it is about rather than in a banner.
  await expect(page.getByRole("dialog", { name: "Save your signing secret" })).toBeHidden();
  await expect(page.getByText(/private, loopback or link-local/)).toBeVisible();
  await expect(page.getByLabel("Endpoint URL")).toHaveAttribute("aria-invalid", "true");
});

test("distinguishes a new dispatch from an idempotency hit", async ({ page }) => {
  await openEndpoints(page);

  const key = `e2e-${process.pid}-${Date.now()}`;
  const panel = page.getByRole("region", { name: "Send a test event" });

  await panel.getByLabel("Event type").fill("order.created");
  await panel.getByLabel("Idempotency key").fill(key);
  await panel.getByRole("button", { name: "Send event" }).click();

  // 202: the status line, not the body's `duplicate` flag.
  await expect(panel.getByRole("status")).toContainText("202 Accepted");

  await panel.getByRole("button", { name: "Send event" }).click();
  await expect(panel.getByRole("status")).toContainText("200 OK — duplicate");
});

test("refuses to send a payload that is not JSON", async ({ page }) => {
  await openEndpoints(page);

  const panel = page.getByRole("region", { name: "Send a test event" });
  await panel.getByLabel("Event type").fill("order.created");
  await panel.getByLabel("Payload").fill("{ not json");
  await panel.getByRole("button", { name: "Send event" }).click();

  await expect(panel.getByText(/not valid JSON/)).toBeVisible();
  await expect(panel.getByRole("status")).toBeHidden();
});

test("reaches the create form from the command palette, from another route", async ({ page }) => {
  await routeApiThroughMsw(page);
  await signIn(page);
  await page.goto("/deliveries");
  await expect(page.getByRole("heading", { name: "Deliveries", level: 1 })).toBeVisible();

  await page.getByRole("button", { name: "Search" }).click();
  const palette = page.getByRole("dialog");
  await expect(palette).toBeVisible();
  await palette.getByRole("combobox").fill("New endpoint");
  await palette.getByRole("option", { name: "New endpoint" }).click();

  // The command navigates and the URL says what to open, because a palette
  // cannot open a dialog in a component that is not mounted.
  await expect(page).toHaveURL(/\/endpoints\?panel=new$/);
  await expect(page.getByRole("dialog", { name: "New endpoint" })).toBeVisible();
});

test("creates an endpoint end to end with no mouse at all", async ({ page }) => {
  await openEndpoints(page);
  const url = endpointUrl();

  // Reached by keyboard rather than clicked, which is the point of the case.
  const newEndpoint = page.getByRole("button", { name: "New endpoint" }).first();
  await newEndpoint.focus();
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog", { name: "New endpoint" });
  await expect(dialog).toBeVisible();

  await dialog.getByLabel("Endpoint URL").focus();
  await page.keyboard.type(url);
  await page.keyboard.press("Tab");
  await page.keyboard.type("order.created");
  await page.keyboard.press("Enter");

  await dialog.getByRole("button", { name: "Create endpoint" }).focus();
  await page.keyboard.press("Enter");

  const reveal = page.getByRole("dialog", { name: "Save your signing secret" });
  await expect(reveal).toBeVisible();

  // Focus is inside the reveal dialog, not left behind on the form underneath.
  await expect(reveal.locator(":focus")).toHaveCount(1);

  await reveal.getByRole("checkbox").focus();
  await page.keyboard.press("Space");
  await reveal.getByRole("button", { name: "Done" }).focus();
  await page.keyboard.press("Enter");

  await expect(reveal).toBeHidden();
  await expect(page.getByRole("link", { name: url, exact: true })).toBeVisible();
});

test("deletes an endpoint behind a confirmation", async ({ page }) => {
  await openEndpoints(page);
  const url = endpointUrl();

  await createEndpoint(page, url);
  await page
    .getByRole("dialog", { name: "Save your signing secret" })
    .getByRole("checkbox")
    .check();
  await page.getByRole("button", { name: "Done" }).click();

  const row = page.getByRole("row").filter({ hasText: url });
  await row.getByRole("button", { name: `Delete ${url}` }).click();

  const confirm = page.getByRole("dialog", { name: "Delete this endpoint?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Delete endpoint" }).click();

  await expect(page.getByRole("link", { name: url, exact: true })).toBeHidden();

  await page.reload();
  await expect(page.getByRole("link", { name: url, exact: true })).toBeHidden();
});
