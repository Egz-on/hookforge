import { expect, test, type Page } from "@playwright/test";

import { ENDPOINT_IDS } from "@/mocks/fixtures/endpoints";
import { seedDeadLetterRow } from "@/mocks/fixtures/deliveries";

import { signIn } from "./auth";
import { resetMockData, routeApiThroughMsw, startMockApi, stopMockApi } from "./mock-api";
import { routeDeliveryStream, type MockDeliveryStream, type MockStreamFrame } from "./mock-ws";

/**
 * The live dashboard, against a socket the spec controls.
 *
 * These are the cases only a browser can settle: that ONE connection is opened
 * for the whole app (the provider lives in the layout, not a page), that a
 * frame pushed into that socket becomes a visible row without any request
 * being made, that a dropped socket comes back on its own, and — the phase's
 * central claim — that what was missed while the socket was down arrives via
 * REST on reconnect, not via the stream that never saw it.
 */

test.beforeAll(startMockApi);
test.afterAll(stopMockApi);
// The reconcile test seeds a row into the per-worker store; reset per test so
// no spec inherits another's ledger.
test.beforeEach(resetMockData);

function frame(overrides: Partial<MockStreamFrame> = {}): MockStreamFrame {
  return {
    delivery_id: "9d1f7c35-2a84-4b60-9e57-08c3d6a2f491",
    endpoint_id: ENDPOINT_IDS.orders,
    status: "success",
    latency_ms: 143,
    error: null,
    ...overrides,
  };
}

async function openDashboard(page: Page): Promise<MockDeliveryStream> {
  const stream = await routeDeliveryStream(page);
  await routeApiThroughMsw(page);
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  return stream;
}

test("opens exactly one authenticated socket and reports Live", async ({ page }) => {
  const stream = await openDashboard(page);

  const connection = await stream.nextConnection();
  // The credential rides the query string — the contract's auth-before-accept —
  // and it must be the short-lived access token, never nothing.
  expect(connection.url.pathname).toBe("/ws/deliveries");
  expect(connection.url.searchParams.get("token")).toBeTruthy();

  await expect(page.getByRole("status").filter({ hasText: "Live" })).toBeVisible();

  // Navigating within the app group must NOT open a second subscription: the
  // provider sits in the layout, and every page reads the same stream.
  await page.getByRole("link", { name: "Deliveries" }).click();
  await expect(page.getByRole("heading", { name: "Deliveries", level: 1 })).toBeVisible();
  expect(stream.connections).toHaveLength(1);
});

test("a streamed outcome becomes a feed row — no request, no reload", async ({ page }) => {
  const stream = await openDashboard(page);
  const connection = await stream.nextConnection();

  connection.send(frame({ status: "dead_letter", latency_ms: 9987, error: "http_500" }));

  const feed = page.getByRole("list", { name: "Live delivery feed, newest first" });
  await expect(feed.getByRole("listitem")).toHaveCount(1);
  await expect(feed.getByText("Dead-letter")).toBeVisible();
  await expect(feed.getByText("http_500")).toBeVisible();

  // A malformed frame is dropped at the Zod edge — the board must not care.
  connection.sendRaw("not json at all");
  connection.send(frame({ delivery_id: "0f8f4b12-6c3d-47e9-8a25-b91d0c47e532" }));
  await expect(feed.getByRole("listitem")).toHaveCount(2);
});

test("pause freezes the visible feed while the stream keeps flowing", async ({ page }) => {
  const stream = await openDashboard(page);
  const connection = await stream.nextConnection();

  connection.send(frame());
  const feed = page.getByRole("list", { name: "Live delivery feed, newest first" });
  await expect(feed.getByRole("listitem")).toHaveCount(1);

  await page.getByRole("button", { name: "Pause live updates" }).click();
  connection.send(frame({ delivery_id: "0f8f4b12-6c3d-47e9-8a25-b91d0c47e532" }));
  connection.send(frame({ delivery_id: "1a2b3c4d-5e6f-4708-9a1b-2c3d4e5f6071" }));

  // Drain the board's rAF batch before asserting: the hook commits once per
  // animation frame, so an immediate count of 1 would pass even with pause
  // broken (the new rows simply had not rendered yet). Two frames — one for
  // the scheduled flush, one for React's commit — make the freeze the only
  // way the count stays 1.
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)));
      }),
  );

  // The snapshot holds…
  await expect(feed.getByRole("listitem")).toHaveCount(1);

  // …and resuming shows the true present, missed rows included.
  await page.getByRole("button", { name: "Resume live updates" }).click();
  await expect(feed.getByRole("listitem")).toHaveCount(3);
});

test("reconnects by itself after a drop and reconciles the gap from REST", async ({ page }) => {
  const stream = await openDashboard(page);
  const first = await stream.nextConnection();

  await expect(page.getByRole("status").filter({ hasText: "Live" })).toBeVisible();

  // The outage: the far side dies, and — while nobody is listening — the
  // engine writes a dead letter. The stream never carried it; only the DB
  // (here: the fixture store the REST mock answers from) knows.
  first.close(1006);
  const missed = seedDeadLetterRow(ENDPOINT_IDS.staging);

  // Backoff runs on its own; the next accept flips the indicator back.
  await stream.nextConnection();
  await expect(page.getByRole("status").filter({ hasText: "Live" })).toBeVisible();

  // The reconcile: reconnecting invalidated the deliveries namespace, so the
  // board's REST surfaces refetch and the missed row appears — from history,
  // not from the tail. The deliveries page is where rows are visible.
  await page.getByRole("link", { name: "Deliveries" }).click();
  await expect(page.getByRole("link", { name: missed.id.split("-")[0] })).toBeVisible();
});

test("a 4401 close is answered with one silent refresh and a reconnect", async ({ page }) => {
  const stream = await openDashboard(page);
  const first = await stream.nextConnection();

  const refreshed = page.waitForResponse(
    (response) => response.url().includes("/api/session/refresh") && response.ok(),
  );

  // The server revokes the token mid-session: the client must refresh once,
  // silently, and come back — no login screen, no user action.
  first.close(4401);

  await refreshed;
  await stream.nextConnection();
  await expect(page.getByRole("status").filter({ hasText: "Live" })).toBeVisible();
  await expect(page).not.toHaveURL(/\/login/);
});

test("the deliveries board offers streamed outcomes instead of reshuffling under you", async ({
  page,
}) => {
  const stream = await openDashboard(page);
  await stream.nextConnection();

  // Client-side navigation: the same socket keeps serving the next screen.
  await page.getByRole("link", { name: "Deliveries", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Deliveries", level: 1 })).toBeVisible();
  const rows = page.getByRole("table", { name: "Deliveries" }).getByRole("row");
  await expect(rows.nth(1)).toBeVisible();
  const before = await rows.count();

  const connection = stream.connections[0]!;
  connection.send(frame());
  connection.send(
    frame({
      delivery_id: "2b6e04a1-77c3-4f19-8d5e-c1a9b3e6f024",
      status: "dead_letter",
      error: "http_500",
    }),
  );

  // Counted and offered — the rows themselves have not moved.
  const pill = page.getByRole("button", { name: "2 new outcomes, show them" });
  await expect(pill).toBeVisible();
  expect(await rows.count()).toBe(before);

  // Asking for them reloads the view from REST and starts the count again.
  const reload = page.waitForRequest(
    (request) => request.method() === "GET" && /\/api\/v1\/deliveries\?/.test(request.url()),
  );
  await pill.click();
  await reload;
  await expect(page.getByRole("button", { name: /new outcomes?, show them$/ })).toHaveCount(0);
});

/** WAAPI animations the feed's FLIP started (`useFlip` tags its own). */
function flipAnimationCount(page: Page): Promise<number> {
  return page.evaluate(
    () => document.getAnimations().filter((animation) => animation.id === "flip").length,
  );
}

test("a row that streams in drops onto the rail and pushes its siblings down", async ({ page }) => {
  const stream = await openDashboard(page);
  await stream.nextConnection();
  const connection = stream.connections[0]!;
  const feed = page.getByRole("list", { name: "Live delivery feed, newest first" });

  connection.send(frame());
  await expect(feed.getByRole("listitem")).toHaveCount(1);

  // The second arrival animates in, and the first glides down out of its way:
  // two FLIPs in flight together.
  connection.send(frame({ delivery_id: "2b6e04a1-77c3-4f19-8d5e-c1a9b3e6f024" }));
  await expect(feed.getByRole("listitem")).toHaveCount(2);
  expect(await flipAnimationCount(page)).toBe(2);
});

test("reduced motion keeps every row and number, and moves nothing", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const stream = await openDashboard(page);
  await stream.nextConnection();

  // The strip still names what it shows; only its slide is gone.
  await expect(page.getByRole("img", { name: /^Outcomes per second over the last/ })).toBeVisible();

  const connection = stream.connections[0]!;
  const feed = page.getByRole("list", { name: "Live delivery feed, newest first" });
  connection.send(frame());
  await expect(feed.getByRole("listitem")).toHaveCount(1);
  connection.send(frame({ delivery_id: "2b6e04a1-77c3-4f19-8d5e-c1a9b3e6f024" }));
  await expect(feed.getByRole("listitem")).toHaveCount(2);

  // Rows arrive; nothing is animated into place.
  expect(await flipAnimationCount(page)).toBe(0);
});
