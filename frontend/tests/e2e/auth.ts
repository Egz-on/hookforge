import { expect, type Locator, type Page, type Response } from "@playwright/test";

import { SESSION_ROUTES } from "@/lib/api/client-config";

/**
 * Getting through the front door, once, for every spec that needs to be behind
 * it.
 *
 * Every helper here drives the *UI* — it fills the register form and presses the
 * button a person would. Seeding a session by writing cookies into the context
 * would be faster and would prove nothing: the cookies are exactly what is under
 * test, and a spec that minted its own would pass against an app whose register
 * route never wrote one.
 */

export interface Credentials {
  readonly email: string;
  readonly password: string;
  readonly workspaceName: string;
}

/** Where a signed-in visitor lands, and where a signed-out one is sent. */
export const DASHBOARD_URL = /\/dashboard$/;
export const LOGIN_URL = /\/login$/;

let minted = 0;

/**
 * A different account every time, and one that names itself when it fails.
 *
 * The mock's user directory is module state inside the Next server — one process
 * for the whole run, deliberately never reset, because that is what makes token
 * rotation observable at all. Two specs that both registered `e2e@hookforge.test`
 * would race for it and the loser would get the 409 that means "already
 * registered". The pid separates parallel workers; the counter separates tests
 * inside one.
 */
export function newCredentials(): Credentials {
  minted += 1;

  return {
    email: `e2e-${process.pid}-${minted}@hookforge.test`,
    // Comfortably past the contract's eight-character minimum, so a spec that
    // fails here is failing about the flow and not about the password rule.
    password: "signal-room-2026",
    workspaceName: `E2E ${process.pid}-${minted}`,
  };
}

/**
 * The exchange every document boots with: `SessionProvider` asks the BFF whether
 * a session survived, exactly once per page, from an effect.
 *
 * Handed back as an un-awaited promise so a caller can arm it *before* the
 * navigation that causes it — a response that has already landed is one
 * `waitForResponse` will never see.
 */
export function bootRefresh(page: Page): Promise<Response> {
  return page.waitForResponse(
    (response) => new URL(response.url()).pathname === SESSION_ROUTES.refresh,
  );
}

/**
 * A cold navigation that does not return until React has taken the page over.
 *
 * Filling a controlled input before hydration is a keystroke thrown away: React
 * reconciles the field back to the empty string the server rendered, and the spec
 * then submits a blank form and fails on a validation message it caused itself.
 * The boot refresh is the cheapest proof available that client React is running,
 * because nothing but an effect can have sent it.
 *
 * `networkidle` would be the obvious alternative and does not work here: the
 * sidebar links to `/endpoints`, `/deliveries`, `/analytics` and `/settings`,
 * which are Phase 3 and do not exist yet, so Next prefetches four RSC payloads
 * that answer 404 — and Chromium never reports those responses as finished. The
 * console is permanently "loading" as far as Playwright is concerned.
 */
export async function visit(page: Page, path: string): Promise<void> {
  const booted = bootRefresh(page);

  await page.goto(path);
  await booted;
}

/**
 * Registers a brand-new workspace through the register form and returns the
 * credentials it used, leaving the page on the dashboard.
 *
 * Registering rather than logging in as the seeded fixture user, because it is
 * the only flow that produces an account this test owns outright — `SEEDED_USER`
 * is shared by every worker, and a spec that logged it out would sign the others
 * out mid-assertion.
 */
export async function signIn(page: Page): Promise<Credentials> {
  const credentials = newCredentials();

  await visit(page, "/register");

  await page.getByLabel("Email").fill(credentials.email);
  await page.getByLabel("Password").fill(credentials.password);
  await page.getByLabel("Workspace name").fill(credentials.workspaceName);
  await page.getByRole("button", { name: "Create workspace" }).click();

  await expect(page).toHaveURL(DASHBOARD_URL);
  // The URL changes as the navigation commits, which is before the console has
  // painted anything. Waiting for the chrome is what makes "signed in" mean "the
  // console is usable", which is what every caller of this actually wants.
  await expect(userMenuTrigger(page)).toBeVisible();

  return credentials;
}

/** Submits the login form on whatever `/login` the page is already showing. */
export async function logIn(page: Page, credentials: Credentials): Promise<void> {
  await page.getByLabel("Email").fill(credentials.email);
  await page.getByLabel("Password").fill(credentials.password);
  // A `button`, so neither the card's "Sign in" heading nor the register
  // screen's "Sign in" link can be what gets pressed.
  await page.getByRole("button", { name: "Sign in" }).click();
}

/**
 * The avatar in the top bar. Named by a substring rather than in full because the
 * accessible name carries the address ("Account menu for ada@…") — which is a
 * fact one spec asserts on and none of the others should have to restate.
 */
export function userMenuTrigger(page: Page): Locator {
  return page.getByRole("button", { name: "Account menu" });
}

export async function openUserMenu(page: Page): Promise<Locator> {
  await userMenuTrigger(page).click();

  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();

  return menu;
}

/** Logs out the way a user does — through the menu — and waits for the landing. */
export async function signOut(page: Page): Promise<void> {
  await openUserMenu(page);
  await page.getByRole("menuitem", { name: "Log out" }).click();

  await expect(page).toHaveURL(LOGIN_URL);
}
