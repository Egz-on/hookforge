import { expect, test, type Page } from "@playwright/test";

import { REFRESH_COOKIE, SESSION_HINT_COOKIE, SESSION_ROUTES } from "@/lib/api/client-config";

import { bootRefresh, DASHBOARD_URL, openUserMenu, signIn } from "./auth";

/**
 * The fetcher's two failure policies — `401 → refresh → retry once` and the 429
 * replay — proved through a browser rather than through a mock.
 *
 * `lib/api/fetcher.test.ts` already covers both at the MSW level, and covers them
 * more thoroughly than anything here can (three concurrent 401s collapsing to one
 * refresh, a terminal second 401, `Retry-After` refused on a POST). What it
 * cannot cover is the composition: under Vitest `RETRY_DISABLED` switches the
 * query layer's retries off, the fetcher is called directly rather than by
 * TanStack, and there is no cookie jar, no BFF and no gate. Every one of those is
 * a participant in what these specs assert, and every one of them is absent from
 * the unit run *by design*. So this file is not a second copy of that one; it is
 * the only place the policy is observed end to end.
 *
 * The call under all four is `GET /api/session/me`. It is the app's only
 * authenticated, browser-issued data call, and it goes through `apiRequest`,
 * which is the module that owns both policies — which is exactly why this file
 * could not exist until identity became a query. The phase document's
 * `Gaps worth naming` section recorded that absence for as long as it lasted.
 *
 * **One substitution, stated rather than hidden.** The plan's 429 row names
 * `POST /events/send` for the "a mutation must not silently retry" half. There is
 * no such call site in this app and will not be one before Phase 4, so the row is
 * covered through the POST that does exist and that a user can actually provoke:
 * the logout mutation, which is the console's only mutation wired to a toast.
 *
 * The substitution is not free and the difference is worth being precise about.
 * `sessionLogout` goes through `lib/api/session-client.ts` — a raw `fetch`, not
 * `apiRequest` — because a refresh implemented in terms of the module that calls
 * the refresh would be a cycle. So the logout spec does **not** exercise
 * `retryOnRateLimit` defaulting to false off a non-GET; the thing keeping that
 * request from being sent twice is `mutations: { retry: false }` on the query
 * client, and that is what the spec breaks if it regresses. The fetcher's own
 * refusal to replay a POST has no browser-visible call site in Phase 2 at all,
 * and stays covered where it already is — `lib/api/fetcher.test.ts`. Nor does
 * anything here make a replay *cost* something: a second `/events/send` is a
 * second webhook, and that consequence arrives with the send action in Phase 4.
 */

/** The gate's redirect for a bounced-off dashboard, spelled as `URLSearchParams` writes it. */
const GATED_LOGIN_URL = /\/login\?next=%2Fdashboard$/;

/** The `Retry-After` these specs send. Seconds, because that is the format the API uses. */
const RETRY_AFTER_SECONDS = 1;

/** Long enough for a bounce to have happened, and it is the only way to see one. */
const SETTLE_MS = 500;

interface Fault {
  status: number;
  /** The `{detail, code}` envelope every real failure on this path carries. */
  code: string;
  detail: string;
  headers?: Record<string, string>;
}

interface HeldFault {
  /**
   * When the interceptor dealt with each call, in order: for the faulted one the
   * moment the failure was *delivered*, for every other one the moment the
   * request arrived. Those are the two instants a retry delay sits between.
   */
  readonly servedAt: readonly number[];
  /** Delivers the fault. Nothing downstream of it can happen until this is called. */
  release(): void;
}

/**
 * Fails the next request to `pattern`, once, and lets every later one through to
 * the real app.
 *
 * `page.route` rather than the `msw/node` bridge in `tests/e2e/mock-api.ts`,
 * because the bridge exists to answer requests the app has no other server for
 * and this one has: `/api/session/me` is a route handler in this repository, and
 * every call after the injected failure has to reach it for the recovery to mean
 * anything. Plain interception is also the only mechanism that can fail a
 * *specific* call rather than a path.
 *
 * The fault is withheld until `release()` on purpose, and it is what makes these
 * specs deterministic rather than merely reliable. Two things need to be true
 * before the failure lands: the boot refresh has to be out of the way (it is a
 * refresh this file does not count), and — in the terminal spec — the refresh
 * cookie has to be gone. Both are conditions on the test process, and a request
 * already in flight cannot be made to wait for them any other way.
 */
async function failNextCall(page: Page, pattern: string, fault: Fault): Promise<HeldFault> {
  const servedAt: number[] = [];
  let release!: () => void;
  const armed = new Promise<void>((resolve) => {
    release = resolve;
  });

  let calls = 0;

  await page.route(pattern, async (route) => {
    calls += 1;

    if (calls > 1) {
      servedAt.push(Date.now());
      await route.continue();
      return;
    }

    await armed;
    servedAt.push(Date.now());
    await route.fulfill({
      status: fault.status,
      headers: { "content-type": "application/json", ...fault.headers },
      body: JSON.stringify({ detail: fault.detail, code: fault.code }),
    });
  });

  return { servedAt, release };
}

/** Every refresh the page asks for from now on, in order. */
function recordRefreshes(page: Page): string[] {
  const seen: string[] = [];

  page.on("request", (request) => {
    if (new URL(request.url()).pathname === SESSION_ROUTES.refresh) seen.push(request.url());
  });

  return seen;
}

/** Every main-frame navigation from now on — the only way to observe one that un-happens. */
function recordNavigations(page: Page): string[] {
  const seen: string[] = [];

  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) seen.push(frame.url());
  });

  return seen;
}

/**
 * A cold document holding a live session, with the identity call armed and held.
 *
 * The reload is what makes the timing tractable. Signing in fires `/me` from the
 * `(auth)` provider stack and then again from `(app)`'s, because the two route
 * groups are sibling layouts and the navigation between them unmounts one and
 * mounts the other — TanStack aborts the first fetch as its last observer goes
 * away. A reload has one tree, one mount and therefore one call, which is the
 * difference between counting requests and guessing at them.
 */
async function reloadWithFault(page: Page, fault: Fault): Promise<HeldFault> {
  const held = await failNextCall(page, `**${SESSION_ROUTES.me}`, fault);

  // Armed before the navigation that causes it: a response that has already
  // landed is one `waitForResponse` will never see.
  const booted = bootRefresh(page);
  await page.reload();
  await booted;

  return held;
}

test.describe("reactive refresh", () => {
  /**
   * The plan's row: *force the first data call `401` then a valid refresh → the
   * call succeeds after one retry.*
   */
  test("retries the identity call once, behind exactly one refresh", async ({ page }) => {
    const user = await signIn(page);

    const me = await reloadWithFault(page, {
      status: 401,
      code: "token_expired",
      detail: "The access token has expired.",
    });

    // Counted from here rather than from the start of the test: every cold
    // document boots by asking whether a session survived, and `reloadWithFault`
    // has just awaited that one. Everything after this line was caused by the
    // 401 below and by nothing else.
    const refreshes = recordRefreshes(page);

    me.release();

    // The address is the proof the retry carried a *usable* token: it exists
    // nowhere in this browser except in the answer to `/me`, so a shell that
    // recovered without one would render the anonymous avatar instead.
    await expect(
      page.getByRole("button", { name: `Account menu for ${user.email}` }),
    ).toBeVisible();

    // Two calls: the 401 and the replay. `apiRequest` allows exactly one, and a
    // third would mean the handshake had started looping.
    expect(me.servedAt).toHaveLength(2);
    // The assertion that matters most. A refresh per waiter — or a refresh per
    // retry — is a storm against a rotating cookie, which the backend reads as a
    // replayed token and answers by revoking every session the user has.
    expect(refreshes).toHaveLength(1);
    // And the recovery was silent: nobody was sent to the login screen on the way.
    await expect(page).toHaveURL(DASHBOARD_URL);
  });

  /**
   * The plan's other half: *force refresh `401` → redirected to `/login`.*
   *
   * The refresh is failed by deleting the refresh cookie rather than by faking a
   * 401 at the browser boundary, and that is the whole point of the spec. The
   * real route answers `no_session` *and clears the hint cookie the gate reads*;
   * a synthetic 401 would leave the hint in place, `/login` would bounce straight
   * back to `/dashboard`, and this test would be asserting the absence of a loop
   * whose cause it had just removed. The loop was a real bug (see the
   * `unavailable` row in the phase document's review table) and this is its
   * regression test, so the cookie has to be genuinely gone for the genuine
   * reason.
   */
  test("sends the user to the login screen when the refresh is refused, and leaves them there", async ({
    page,
    context,
  }) => {
    await signIn(page);

    const me = await reloadWithFault(page, {
      status: 401,
      code: "token_expired",
      detail: "The access token has expired.",
    });

    // After the boot refresh, so the token this deletes is the rotated one the
    // reload just wrote — and the only one left that could answer the retry.
    await context.clearCookies({ name: REFRESH_COOKIE });

    const navigations = recordNavigations(page);
    me.release();

    await expect(page).toHaveURL(GATED_LOGIN_URL);

    // The gate can only let this page render because the refresh route cleared
    // the hint on its way out. Reading it from the context and not from
    // `document.cookie`: both cookies are `httpOnly`.
    const names = (await context.cookies()).map((cookie) => cookie.name);
    expect(names).not.toContain(SESSION_HINT_COOKIE);

    // Proving a navigation did *not* happen needs a window to watch it in rather
    // than a state to poll — the bounce this guards against is a redirect that
    // happens and un-happens between two assertions.
    await page.waitForTimeout(SETTLE_MS);
    expect(navigations.filter((url) => url.includes("/dashboard"))).toEqual([]);
    await expect(page).toHaveURL(GATED_LOGIN_URL);
  });
});

test.describe("rate limiting", () => {
  /**
   * The plan's row: *MSW returns `429 Retry-After: 1` for a GET → the query
   * retries after the delay and succeeds.*
   *
   * The wait is real, on the real clock, because that is the only part of the
   * policy a unit test cannot check: `fetcher.test.ts` asserts the request is
   * replayed, this asserts the caller actually sat out the second the server
   * asked for.
   *
   * It does not — and cannot — say *which* layer replayed it. Two of them will:
   * `apiRequest` replays inside a single attempt, and if it did not, the query
   * client's `retryDelay` reads the same `Retry-After` off the same `AppError`
   * and replays the attempt. That is deliberate ("the two compose", in
   * `query-provider.tsx`) and it is invisible from a browser — both produce one
   * extra request, one second later, and a resolved query. Taking the fetcher's
   * replay away and leaving the query client's was tried, and this spec still
   * passed; taking both away fails it. That is the honest reading of the design
   * rather than a hole in the test.
   */
  test("replays a rate-limited GET once, after the delay the server asked for", async ({
    page,
  }) => {
    const user = await signIn(page);

    const me = await reloadWithFault(page, {
      status: 429,
      code: "rate_limit_exceeded",
      detail: "Rate limit exceeded.",
      headers: { "retry-after": String(RETRY_AFTER_SECONDS) },
    });

    me.release();

    await expect(
      page.getByRole("button", { name: `Account menu for ${user.email}` }),
    ).toBeVisible();

    expect(me.servedAt).toHaveLength(2);

    const [refused, replayed] = me.servedAt;
    // Non-null through the length assertion above; `noUncheckedIndexedAccess`
    // does not know that, and a `!` would be the one form of this that lies.
    if (refused === undefined || replayed === undefined) throw new Error("unreachable");

    // `setTimeout` never fires early, so this is a floor and not an
    // approximation — a replay that arrived sooner means the header was ignored
    // and the app is hammering a limiter that just told it to stop.
    expect(replayed - refused).toBeGreaterThanOrEqual(RETRY_AFTER_SECONDS * 1000);
  });

  /**
   * The plan's other half, through the substitution the file header names: *a
   * POST 429 does **not** silently retry (toast shown).*
   *
   * What holds the "once" here is `mutations: { retry: false }` on the query
   * client, and only that — this POST is `session-client`'s raw `fetch`, so
   * `apiRequest`'s non-GET rate-limit refusal is not in this path. The header
   * says why, and `lib/api/fetcher.test.ts` is where that half lives.
   */
  test("refuses to replay a rate-limited logout and says so", async ({ page, context }) => {
    await signIn(page);

    const attempts: string[] = [];
    await page.route(`**${SESSION_ROUTES.logout}`, async (route) => {
      attempts.push(route.request().url());
      await route.fulfill({
        status: 429,
        headers: {
          "content-type": "application/json",
          "retry-after": String(RETRY_AFTER_SECONDS),
        },
        body: JSON.stringify({ detail: "Rate limit exceeded.", code: "rate_limit_exceeded" }),
      });
    });

    await openUserMenu(page);
    await page.getByRole("menuitem", { name: "Log out" }).click();

    // The toast itself, not `getByText`. Radix mirrors a toast's whole text into
    // a separate `role="status"` announce region for about a second so a screen
    // reader hears it, so for that second every word on screen matches twice and
    // a strict locator fails — intermittently, on whichever assertion runs
    // inside the window. The viewport is an `ol` and each toast an `li`; the
    // mirror is neither.
    const notice = page.getByRole("listitem").filter({ hasText: "Could not sign out" });

    // The action's own name, not the failure class's: `useErrorToast` prefers a
    // caller-supplied title because "Could not sign out" says which thing failed.
    await expect(notice).toBeVisible();
    // The one failure that fixes itself if the user does nothing, so the advice
    // is the wait rather than an apology — and the seconds come from the header.
    await expect(notice).toContainText(`Try again in ${RETRY_AFTER_SECONDS} second.`);

    // One attempt, and the toast is the proof the mutation has settled — a
    // replay would have had to happen before it to be missed by this.
    expect(attempts).toHaveLength(1);

    // And the app did not report a sign-out that never happened. Both cookies are
    // `httpOnly`, so only the BFF route — which this test never let run — can
    // clear them; navigating away here would have stranded a live seven-day
    // refresh token in the browser of somebody who asked to leave.
    await expect(page).toHaveURL(DASHBOARD_URL);
    const names = (await context.cookies()).map((cookie) => cookie.name);
    expect(names).toContain(REFRESH_COOKIE);
    expect(names).toContain(SESSION_HINT_COOKIE);
  });
});
