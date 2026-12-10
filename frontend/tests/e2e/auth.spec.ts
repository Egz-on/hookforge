import { expect, test } from "@playwright/test";

import { REFRESH_COOKIE, SESSION_HINT_COOKIE } from "@/lib/api/client-config";

import {
  bootRefresh,
  DASHBOARD_URL,
  LOGIN_URL,
  logIn,
  openUserMenu,
  signIn,
  signOut,
  visit,
} from "./auth";

/**
 * The session, end to end, in the only environment where the claim means
 * anything.
 *
 * Every unit test in this phase mocks one side of the exchange: the provider
 * tests fake the BFF, the route tests fake the backend, and neither can observe
 * the thing the phase is actually about — a browser that keeps an `httpOnly`
 * cookie across a document boundary and rehydrates an in-memory token from it.
 * That is the whole reason these specs run against a production build with a
 * real cookie jar.
 *
 * The backend under all of it is `mocks/handlers.ts`, mounted *inside* the Next
 * server by `instrumentation.ts` (see the `webServer.env` note in
 * `playwright.config.ts`). The BFF routes themselves are untouched by that — they
 * really read the cookie and really rotate it — so what is being tested here is
 * this repository, with only the Python API replaced.
 */

/** The gate's redirect, spelled the way `URLSearchParams` serialises it. */
const GATED_LOGIN_URL = /\/login\?next=%2Fdashboard$/;

/**
 * `?next=` values that name somewhere else entirely. The first is the obvious
 * one; the second is the one that gets through a naive `startsWith("/")` check,
 * because a protocol-relative URL is an origin wearing a path's clothes.
 */
const OFF_ORIGIN_NEXT = ["https://evil.example", "//evil.example"] as const;

function originOf(baseURL: string | undefined): string {
  if (baseURL === undefined) throw new Error("playwright.config.ts must set `use.baseURL`.");
  return new URL(baseURL).origin;
}

test.describe("registering", () => {
  test("signs the new workspace in and shows the address in the user menu", async ({ page }) => {
    const user = await signIn(page);

    await expect(page).toHaveURL(DASHBOARD_URL);

    // The address is the evidence, and it is evidence of the whole chain: the
    // access token carries no email claim, so the only way this string reaches
    // the top bar is the register route chaining a login, the browser holding
    // the access token in memory, and `GET /api/session/me` proxying that bearer
    // to the backend and being told who it belongs to.
    const menu = await openUserMenu(page);
    await expect(menu).toContainText(user.email);
  });
});

test.describe("session persistence", () => {
  test("survives a reload without flashing the login screen", async ({ page }) => {
    const user = await signIn(page);

    // Recorded rather than sampled: the flash this guards against is a redirect
    // that happens and un-happens between two assertions, so the only way to
    // catch it is to watch every navigation the reload produces. Same-document
    // history moves fire this too, which is what `router.replace` would do.
    const visited: string[] = [];
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) visited.push(frame.url());
    });

    // Armed before the reload, because this is the request whose answer decides
    // the session — the redirect this test is about cannot happen before it.
    const booted = bootRefresh(page);
    await page.reload();
    const refreshed = await booted;

    // The refresh cookie outlived the document, which is the whole of "the
    // session persists": the in-memory access token died with the previous page
    // and this exchange is what mints another.
    expect(refreshed.ok()).toBe(true);

    await expect(page).toHaveURL(DASHBOARD_URL);
    await expect(
      page.getByRole("button", { name: `Account menu for ${user.email}` }),
    ).toBeVisible();

    // Proving that a navigation did *not* happen needs a window to watch it in,
    // not a state to poll: `shell-root` redirects from an effect one commit after
    // the refresh settles, so an assertion made immediately would pass before the
    // flash it is looking for could occur.
    await page.waitForTimeout(500);
    expect(visited.filter((url) => url.includes("/login"))).toEqual([]);
  });
});

test.describe("the gate", () => {
  test("sends a deep link to /login and honours it after signing in", async ({ page }) => {
    const user = await signIn(page);
    await signOut(page);

    await visit(page, "/dashboard");
    await expect(page).toHaveURL(GATED_LOGIN_URL);

    await logIn(page, user);
    // Back where they were going, not on the default landing — which is the
    // difference between `next` being honoured and merely being written.
    await expect(page).toHaveURL(DASHBOARD_URL);
  });

  test("turns a signed-in visitor away from /login", async ({ page }) => {
    await signIn(page);

    await visit(page, "/login");

    await expect(page).toHaveURL(DASHBOARD_URL);
  });
});

test.describe("logging out", () => {
  test("clears both cookies and re-gates the console", async ({ page, context }) => {
    await signIn(page);

    await openUserMenu(page);
    await page.getByRole("menuitem", { name: "Log out" }).click();
    await expect(page).toHaveURL(LOGIN_URL);

    // Read from the context, not from `document.cookie`: both cookies are
    // `httpOnly`, so the page cannot see them and a passing in-page assertion
    // would be indistinguishable from the app never clearing them.
    const names = (await context.cookies()).map((cookie) => cookie.name);
    expect(names).not.toContain(REFRESH_COOKIE);
    expect(names).not.toContain(SESSION_HINT_COOKIE);

    // And the gate agrees. A cleared cookie jar that still let the dashboard
    // render would mean the two halves of "signed out" had drifted apart.
    await visit(page, "/dashboard");
    await expect(page).toHaveURL(GATED_LOGIN_URL);
  });
});

test.describe("the open-redirect guard", () => {
  for (const next of OFF_ORIGIN_NEXT) {
    test(`refuses to send a signed-in user to ${next}`, async ({ page, baseURL }) => {
      const user = await signIn(page);
      await signOut(page);

      await visit(page, `/login?next=${encodeURIComponent(next)}`);
      await logIn(page, user);

      // The rejected value falls back to the default landing rather than being
      // repaired into something plausible — see `lib/utils/next-path.ts`.
      await expect(page).toHaveURL(DASHBOARD_URL);
      // The assertion that actually matters: `/dashboard` matches on
      // `evil.example` too, so the origin is checked separately.
      expect(new URL(page.url()).origin).toBe(originOf(baseURL));
    });
  }
});
