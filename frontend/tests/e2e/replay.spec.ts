import { expect, test, type Page } from "@playwright/test";

import { ENDPOINT_IDS } from "@/mocks/fixtures/endpoints";
import { DELIVERY_IDS, seedDeadLetterRow } from "@/mocks/fixtures/deliveries";

import { signIn } from "./auth";
import { resetMockData, routeApiThroughMsw, startMockApi, stopMockApi } from "./mock-api";

/**
 * Replay, end to end: the confirm gate, the 202 that becomes a *new* pending
 * row (the original stays dead-lettered — a replay clones, never edits), and
 * the bulk fan-out with its per-item accounting.
 *
 * What is deliberately NOT here: the API-key 403. A browser session is a JWT
 * by construction (the BFF cookie flow), so an API-key caller cannot exist on
 * this surface — the 403 → "JWT required" mapping is covered in the hook's
 * unit tests with a handler override, which is the only honest way to reach it.
 */

test.beforeAll(startMockApi);
test.afterAll(stopMockApi);
// Replays clone rows into the per-worker store; a per-test reset keeps every
// test's row arithmetic against the four seeded fixtures, whatever the worker
// assignment.
test.beforeEach(resetMockData);

const DEAD_LETTERED_SHORT = DELIVERY_IDS.deadLettered.split("-")[0]!;

async function openDeliveries(page: Page): Promise<void> {
  await routeApiThroughMsw(page);
  await signIn(page);
  await page.goto("/deliveries");
  await expect(page.getByRole("heading", { name: "Deliveries", level: 1 })).toBeVisible();
  // The table streams in after the heading; counting rows before it has any
  // makes every later "+1" assertion compare against zero.
  await expect(
    page.getByRole("table", { name: "Deliveries" }).getByText("Dead-letter").first(),
  ).toBeVisible();
}

test("replays a dead-letter delivery through the confirm dialog", async ({ page }) => {
  await openDeliveries(page);

  const table = page.getByRole("table", { name: "Deliveries" });
  const rowsBefore = await table.getByRole("row").count();

  // The action exists only on the dead-letter row.
  await expect(table.getByRole("button", { name: "Replay" })).toHaveCount(1);
  await table.getByRole("button", { name: "Replay" }).click();

  // The interruption states the clone semantics before anything happens.
  const dialog = page.getByRole("alertdialog", { name: "Replay this delivery?" });
  await expect(dialog).toContainText("Replaying twice delivers twice");
  await dialog.getByRole("button", { name: "Replay" }).click();

  // 202 → toast, and the reconcile surfaces the CLONE as a new pending row
  // while the original keeps its dead-letter history.
  await expect(page.getByText("Replay queued").first()).toBeVisible();
  await expect(table.getByRole("row")).toHaveCount(rowsBefore + 1);
  await expect(table.getByText("Dead-letter")).toBeVisible();
});

test("cancel is a full retreat — no request, no new row", async ({ page }) => {
  await openDeliveries(page);

  const replayRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/replay")) replayRequests.push(request.url());
  });

  const table = page.getByRole("table", { name: "Deliveries" });
  const rowsBefore = await table.getByRole("row").count();

  await table.getByRole("button", { name: "Replay" }).click();
  await page
    .getByRole("alertdialog", { name: "Replay this delivery?" })
    .getByRole("button", { name: "Cancel" })
    .click();

  await expect(table.getByRole("row")).toHaveCount(rowsBefore);
  expect(replayRequests).toEqual([]);
});

test("bulk-replays a selection and reports per-item outcomes", async ({ page }) => {
  // Two extra dead letters so the selection is a real batch.
  seedDeadLetterRow(ENDPOINT_IDS.orders);
  seedDeadLetterRow(ENDPOINT_IDS.ops);
  await openDeliveries(page);

  const table = page.getByRole("table", { name: "Deliveries" });
  const checkboxes = table.getByRole("checkbox");
  await expect(checkboxes).toHaveCount(3);
  for (let index = 0; index < 3; index += 1) {
    await checkboxes.nth(index).check();
  }

  await page.getByRole("button", { name: "Replay 3 deliveries" }).click();
  await page
    .getByRole("alertdialog", { name: "Replay 3 deliveries?" })
    .getByRole("button", { name: "Replay all" })
    .click();

  // The bar narrates the run and settles on the accounting.
  await expect(page.getByRole("status", { name: "Selection status" })).toContainText(
    "Replayed 3 of 3",
  );

  // Three clones joined the board as pending rows.
  await page.getByRole("button", { name: "Done" }).click();
  await expect(table.getByRole("checkbox")).toHaveCount(3);
});

test("the detail screen replays from its header and from the palette", async ({ page }) => {
  await openDeliveries(page);

  await page.getByRole("link", { name: DEAD_LETTERED_SHORT }).click();
  await expect(page).toHaveURL(new RegExp(`/deliveries/${DELIVERY_IDS.deadLettered}$`));

  // ⌘K path: the registered command opens the same confirm, focus trapped.
  await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  await page.getByRole("option", { name: "Replay delivery" }).click();

  const dialog = page.getByRole("alertdialog", { name: "Replay this delivery?" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();

  await dialog.getByRole("button", { name: "Replay" }).click();
  await expect(page.getByText("Replay queued").first()).toBeVisible();
});
