import { expect, test } from "@playwright/test";

import { deliveryFixtures } from "@/mocks/fixtures/deliveries";

import { routeApiThroughMsw, startMockApi, stopMockApi } from "./mock-api";

/**
 * The C→B→A pipeline, end to end in a browser: fetcher → Zod → mapper →
 * view-model → table. The unit suite proves each link in isolation; this proves
 * they are actually wired to each other in a built app, and that the app asks
 * the API for its rows rather than rendering something it had baked in.
 */

test.beforeAll(startMockApi);
test.afterAll(stopMockApi);

/** `shortId` in `features/_mock/components/mock-deliveries-panel`. */
const SHORT_ID_LENGTH = 8;

test.describe("the mock data pipeline", () => {
  test("renders fixture rows and never leaves the app origin", async ({ page, baseURL }) => {
    const offOrigin: string[] = [];
    page.on("request", (request) => {
      const url = request.url();
      // A relative path resolved against the document is what MSW matches on, so
      // anything absolute here means the request escaped to a real host.
      if (!url.startsWith(baseURL ?? "") && !/^(data|blob):/.test(url)) offOrigin.push(url);
    });

    const requested = await routeApiThroughMsw(page);
    await page.goto("/lab");

    const panel = page.getByRole("region", { name: "Mock deliveries" });
    const rows = panel.getByRole("row").filter({ hasNot: page.getByRole("columnheader") });

    // At *least* the seeded rows. It was an exact count until Phase 3 made the
    // delivery store writable: a Playwright worker runs several files in one
    // process, so a spec that fired a test event before this one leaves extra
    // rows behind. `startMockApi` reseeds, which makes the common case exact —
    // but a count is the weaker half of this assertion anyway.
    // `expect.poll`, not `await rows.count()`: the rows arrive through MSW after
    // first paint, and a one-shot read samples a half-rendered table.
    await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(deliveryFixtures.length);

    // Every fixture, matched against the row it produced — a table that rendered
    // the right *number* of rows from the wrong source would still pass a count.
    // Located by content rather than by position, because new deliveries are
    // prepended and would shift every index.
    for (const fixture of deliveryFixtures) {
      const row = rows.filter({ hasText: fixture.id.slice(0, SHORT_ID_LENGTH) });
      await expect(row).toHaveCount(1);

      const cells = row.getByRole("cell");
      await expect(cells.nth(1)).toHaveText(fixture.endpoint_id.slice(0, SHORT_ID_LENGTH));
      await expect(cells.nth(3)).toHaveText(String(fixture.attempt_count));
      await expect(cells.nth(4)).toHaveText(String(fixture.last_http_status ?? "—"));
    }

    expect(requested).toHaveLength(1);
    expect(requested[0]).toContain("/api/v1/deliveries");
    expect(offOrigin).toEqual([]);
  });
});
