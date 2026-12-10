import { expect, test, type Page } from "@playwright/test";

import { signIn } from "./auth";
import { resetMockData, routeApiThroughMsw, startMockApi, stopMockApi } from "./mock-api";

/**
 * The alerting loop as a user walks it: create a rule, pause it, delete it,
 * and read the ledger the engine writes — including the second page the
 * 55-row fixture exists to force.
 */

test.beforeAll(startMockApi);
test.afterAll(stopMockApi);
// The rule store is per-worker module state, and these tests make ABSOLUTE
// assertions against the two seeded rows (one Active pill, a final count).
// Without a per-test reset, the rule test 1 creates survives into test 3 in
// the same worker — guaranteed under CI's single worker.
test.beforeEach(resetMockData);

async function openAlerts(page: Page): Promise<void> {
  await routeApiThroughMsw(page);
  await signIn(page);
  await page.goto("/alerts");
  await expect(page.getByRole("heading", { name: "Alerts", level: 1 })).toBeVisible();
}

test("creates a rule and sees it in the list", async ({ page }) => {
  await openAlerts(page);

  await page.getByRole("button", { name: "New rule" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Destination/).fill("standup@example.com");
  await dialog.getByLabel(/Failure threshold/).fill("7");
  await dialog.getByLabel(/Window minutes/).fill("15");
  await dialog.getByRole("button", { name: "Create rule" }).click();

  await expect(page.getByRole("dialog")).not.toBeVisible();
  const rules = page.getByRole("table", { name: "Alert rules" });
  // `exact` because the row's sr-only action labels ("Delete the rule for
  // standup@example.com") also contain the address.
  await expect(rules.getByText("standup@example.com", { exact: true })).toBeVisible();
});

test("the domain's refusal lands on the field, not in a banner", async ({ page }) => {
  await openAlerts(page);

  // The refusal must come from the SERVER: the form's own schema and the mock
  // backend share an email shape, so any string the form lets through, the
  // mock accepts too — a purely fixture-driven version of this test never
  // issues a request and asserts the local validator instead. The route
  // override (registered last, so it wins over the MSW bridge) plays the
  // domain's InvalidAlertDestinationError for a destination the form likes.
  await page.route("**/api/v1/alert-rules", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 422,
          contentType: "application/json",
          body: JSON.stringify({
            detail: "Destination must be a valid email address",
            code: "InvalidAlertDestinationError",
          }),
        })
      : route.fallback(),
  );

  await page.getByRole("button", { name: "New rule" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Destination/).fill("ops@refused.example.com");
  await dialog.getByLabel(/Failure threshold/).fill("5");
  await dialog.getByLabel(/Window minutes/).fill("10");

  // The request assertion is what keeps this test from going vacuous again.
  const posted = page.waitForRequest(
    (request) => request.url().includes("/api/v1/alert-rules") && request.method() === "POST",
  );
  await dialog.getByRole("button", { name: "Create rule" }).click();
  await posted;

  await expect(dialog.getByLabel(/Destination/)).toHaveAttribute("aria-invalid", "true");
  await expect(dialog).toBeVisible();
});

test("pauses and deletes a rule from its row", async ({ page }) => {
  await openAlerts(page);

  const rules = page.getByRole("table", { name: "Alert rules" });
  await expect(rules.getByText("Active")).toBeVisible();

  await rules.getByRole("button", { name: /Pause/ }).first().click();
  await expect(rules.getByText("Active")).not.toBeVisible();

  await rules
    .getByRole("button", { name: /Delete/ })
    .first()
    .click();
  // `alertdialog`, not `dialog`: a destructive confirm announces urgently.
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete rule" }).click();

  // Two seeded rules, one gone.
  await expect(rules.getByRole("row")).toHaveCount(2);
});

test("the ledger pages through limit/offset to its end", async ({ page }) => {
  await openAlerts(page);

  await page.getByRole("tab", { name: "Notifications" }).click();

  const ledger = page.getByRole("table", { name: "Alert notifications" });
  await expect(ledger.getByRole("row")).toHaveCount(51); // header + the 50-row first page

  await page.getByRole("button", { name: "Load more" }).click();
  await expect(ledger.getByRole("row")).toHaveCount(56); // + the 5-row remainder

  await expect(page.getByText("That is every notification in the ledger.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Load more" })).not.toBeVisible();
});
