import { expect, test, type Page } from "@playwright/test";

import { ENDPOINT_IDS } from "@/mocks/fixtures/endpoints";
import { seedDeadLetterRow } from "@/mocks/fixtures/deliveries";

import { signIn } from "./auth";
import { resetMockData, routeApiThroughMsw, startMockApi, stopMockApi } from "./mock-api";

/**
 * Analytics: the URL-carried window, the derived-series requests it drives,
 * and the honesty split between server tiles and sampled trends.
 */

test.beforeAll(startMockApi);
test.afterAll(stopMockApi);
// The charts test seeds completed rows; reset per test so the seeding is each
// test's own decision rather than an inheritance.
test.beforeEach(resetMockData);

async function openAnalytics(page: Page): Promise<string[]> {
  const requested = await routeApiThroughMsw(page);
  await signIn(page);
  await page.goto("/analytics");
  await expect(page.getByRole("heading", { name: "Analytics", level: 1 })).toBeVisible();
  return requested;
}

test("changing the range rewrites the URL and refetches the window", async ({ page }) => {
  const requested = await openAnalytics(page);

  await page
    .getByRole("radiogroup", { name: "Time range" })
    .getByRole("radio", { name: "7d" })
    .click();
  await expect(page).toHaveURL(/[?&]range=7d/);

  // The derived series asks the deliveries list for the new window — the
  // request carries ISO instants, which is the whole "since/until" contract.
  await expect
    .poll(
      () =>
        requested.filter((url) => url.includes("/api/v1/deliveries") && url.includes("since="))
          .length,
    )
    .toBeGreaterThan(1);

  const url = page.url();
  await page.reload();
  await expect(page).toHaveURL(url);
  await expect(
    page.getByRole("radiogroup", { name: "Time range" }).getByRole("radio", { name: "7d" }),
  ).toBeChecked();
});

test("renders the three charts with their table fallbacks", async ({ page }) => {
  // The seeded fixtures completed on a fixed calendar day that the default
  // 24h window has long since left behind — an empty window is the CORRECT
  // render (ChartEmpty), so give the window something completed *now*.
  seedDeadLetterRow(ENDPOINT_IDS.orders);
  seedDeadLetterRow(ENDPOINT_IDS.ops);
  await openAnalytics(page);

  await expect(page.getByRole("img", { name: "Delivery volume by outcome" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Delivery latency percentiles" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Delivery success rate" })).toBeVisible();

  // The AA fallback: the same numbers as a real table, behind a disclosure.
  const disclosures = page.getByText("View as table");
  await disclosures.first().click();
  await expect(page.getByRole("table").first()).toBeVisible();
});

test("walks to a single endpoint's analytics and back", async ({ page }) => {
  await openAnalytics(page);

  const perEndpoint = page.getByRole("region", { name: "Per-endpoint analytics" });
  await perEndpoint.getByRole("link").first().click();

  await expect(page).toHaveURL(/\/analytics\/endpoints\//);
  // The 24h-only caveat on failure reasons is part of the page's honesty.
  await expect(page.getByText(/last 24 hours/i).first()).toBeVisible();

  await page.getByRole("link", { name: "← Analytics" }).click();
  await expect(page).toHaveURL(/\/analytics$/);
});
