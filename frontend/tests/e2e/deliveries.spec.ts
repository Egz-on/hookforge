import { expect, test, type Page } from "@playwright/test";

import { signIn } from "./auth";
import { routeApiThroughMsw, startMockApi, stopMockApi } from "./mock-api";

/**
 * The deliveries board, its URL-as-state filters, and the attempt timeline.
 *
 * The filter cases are the ones only a browser can settle: that the address bar
 * really carries the view, that reloading it really reproduces it, and that a
 * crafted parameter really is dropped rather than forwarded to the API.
 */

test.beforeAll(startMockApi);
test.afterAll(stopMockApi);

/** The `ops` fixture, which owns both the queued and the backing-off delivery. */
const OPS_ENDPOINT = "https://ops.northwind.example/webhooks/hookforge";
const DEAD_LETTERED = "a41f7d06-3b58-4e29-8fc4-1d2e6b90a573";

async function openDeliveries(page: Page, query = ""): Promise<void> {
  await routeApiThroughMsw(page);
  await signIn(page);
  await page.goto(`/deliveries${query}`);
  await expect(page.getByRole("heading", { name: "Deliveries", level: 1 })).toBeVisible();
}

test("renders every derived state, including the two the API never sends", async ({ page }) => {
  await openDeliveries(page);

  const table = page.getByRole("table", { name: "Deliveries" });
  await expect(table.getByText("Success").first()).toBeVisible();
  await expect(table.getByText("Pending").first()).toBeVisible();
  // `retrying` is a `pending` row with attempts behind it and a retry ahead;
  // `dead-letter` is the contract's terminal status under a readable name.
  await expect(table.getByText("Retrying").first()).toBeVisible();
  await expect(table.getByText("Dead-letter").first()).toBeVisible();
});

test("puts a filter in the URL and reproduces the view on reload", async ({ page }) => {
  await openDeliveries(page);

  await page.getByLabel("Status").selectOption("dead_letter");
  await expect(page).toHaveURL(/[?&]status=dead_letter/);

  await page.getByLabel("Endpoint").selectOption({ label: OPS_ENDPOINT });
  await expect(page).toHaveURL(/[?&]endpoint_id=/);

  const url = page.url();
  await page.reload();

  // The controls come back set from the URL alone — there is no second copy of
  // the truth in component state.
  await expect(page).toHaveURL(url);
  await expect(page.getByLabel("Status")).toHaveValue("dead_letter");
  await expect(page.getByLabel("Endpoint")).not.toHaveValue("");
});

test("clears back to a readable address rather than empty parameters", async ({ page }) => {
  await openDeliveries(page, "?status=success");

  await expect(page.getByLabel("Status")).toHaveValue("success");
  await page.getByRole("button", { name: "Clear filters" }).click();

  await expect(page).toHaveURL(/\/deliveries$/);
});

/**
 * The security half of URL-as-state. A crafted `?status=` must never reach the
 * API or a `<select>` — and dropping it rather than throwing means a mangled
 * link shows deliveries instead of an error page.
 */
test("drops a status the server could not answer instead of forwarding it", async ({ page }) => {
  const requested: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/v1/deliveries")) requested.push(request.url());
  });

  await openDeliveries(page, "?status=%3Cscript%3Ealert(1)%3C/script%3E");

  await expect(page.getByLabel("Status")).toHaveValue("");
  await expect(page.getByRole("table", { name: "Deliveries" })).toBeVisible();
  // The crafted value must never travel. Scoped to the injected string rather
  // than to any `status=` because the dashboard the sign-in lands on now has a
  // legitimate `status=pending` query of its own (the in-retry tile).
  expect(requested.some((url) => url.toLowerCase().includes("script"))).toBe(false);
});

test("offers only the three statuses the API can query", async ({ page }) => {
  await openDeliveries(page);

  const options = await page.getByLabel("Status").locator("option").allTextContents();

  expect(options).toEqual(["Any status", "Pending", "Success", "Dead-letter"]);
});

test("opens a delivery and lists its attempts oldest first", async ({ page }) => {
  await openDeliveries(page);

  await page.getByRole("link", { name: "a41f7d06" }).click();
  await expect(page).toHaveURL(new RegExp(`/deliveries/${DEAD_LETTERED}$`));

  // The read model.
  await expect(page.getByText("Dead-letter").first()).toBeVisible();
  await expect(page.getByRole("figure")).toContainText("This delivery is Dead-letter");

  // The append-only log, in the order the engine wrote it.
  const attempts = page.getByRole("region", { name: "Attempts" }).getByRole("listitem");
  await expect(attempts).toHaveCount(2);
  await expect(attempts.first()).toContainText("500");

  await attempts.first().getByText("Response body").click();
  await expect(attempts.first().getByText("internal server error")).toBeVisible();
});

test("says a queued delivery has no attempts rather than showing an empty log", async ({
  page,
}) => {
  await openDeliveries(page);

  await page.getByRole("link", { name: "8b5d0f27" }).click();

  await expect(page.getByText("No attempts yet")).toBeVisible();
});

test("shows a delivery that the send panel has just created", async ({ page }) => {
  await routeApiThroughMsw(page);
  await signIn(page);
  await page.goto("/endpoints");

  const panel = page.getByRole("region", { name: "Send a test event" });
  await panel.getByLabel("Event type").fill("order.created");
  await panel.getByRole("button", { name: "Send event" }).click();
  await expect(panel.getByRole("status")).toContainText("202 Accepted");

  // The send invalidates the deliveries namespace rather than writing rows the
  // engine owns, so the new deliveries surface the next time the board is read.
  await page.goto("/deliveries?status=pending");

  await expect(page.getByRole("table", { name: "Deliveries" }).getByRole("row")).not.toHaveCount(1);
});
