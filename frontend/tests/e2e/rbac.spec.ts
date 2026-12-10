import { expect, test, type Page } from "@playwright/test";

import { SEEDED_USER } from "@/mocks/fixtures/users";

import { bootRefresh, logIn, userMenuTrigger, visit } from "./auth";
import { routeApiThroughMsw, startMockApi, stopMockApi } from "./mock-api";

/**
 * The RBAC gate, end to end — and the one flow only the seeded user can walk.
 *
 * Every other spec registers a fresh account, which is always the owner of its
 * own workspace and therefore can never *see* a gate from the denied side. The
 * seeded user is the only account with two memberships at two ranks — owner of
 * "Analytical Engine", member of "Signal Room" — so switching workspaces is
 * what turns the same person from admin into member *live*, with no reload and
 * no second sign-in. That switch is exactly the stale-role mechanism faza6's
 * design section describes, exercised through the UI.
 *
 * Read-only by design: these specs never sign the seeded user out, never
 * change a role, and never mutate the shared directory — parallel workers use
 * the same account, and a spec that logged it out would sign the others out
 * mid-assertion (the discipline `auth.ts` records).
 *
 * What this file deliberately does NOT test: the faza6 plan called for an
 * *edge* redirect driven by a role claim in the JWT. The backend mints no such
 * claim (the token carries `sub` alone), the access token never touches a
 * cookie the proxy could read, and the selected workspace lives in
 * `localStorage` — so the edge cannot know a role, by architecture. The gates
 * that exist are the ones asserted here: hidden affordances (UX) and the
 * denied-state screens, with the API's own 403 as the sole authority — that
 * last one covered by the handler and hook tests rather than the browser.
 */

test.beforeAll(startMockApi);
test.afterAll(stopMockApi);

const OWNER_WORKSPACE_NAME = "Analytical Engine";
const MEMBER_WORKSPACE_NAME = "Signal Room";

async function signInSeeded(page: Page): Promise<void> {
  await visit(page, "/login");
  await logIn(page, {
    email: SEEDED_USER.email,
    password: SEEDED_USER.password,
    workspaceName: OWNER_WORKSPACE_NAME,
  });
  await expect(userMenuTrigger(page)).toBeVisible();
}

/**
 * The switcher is the live re-gate's lever. Selecting by accessible name so
 * the spec reads as the interaction it is; the boot refresh has already
 * settled by the time the trigger is visible.
 */
async function switchWorkspace(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: /^Workspace:/ }).click();
  await page.getByRole("menuitemradio", { name }).click();
}

test("the settings nav and palette re-gate live when the workspace switch demotes the viewer", async ({
  page,
}) => {
  await routeApiThroughMsw(page);
  await signInSeeded(page);

  // As the owner: the admin sections are offered.
  await page.goto("/settings/api-keys");
  await expect(page.getByRole("heading", { name: "API keys", level: 1 })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Settings sections" });
  await expect(nav.getByRole("link", { name: "Members" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Audit log" })).toBeVisible();

  // Switch to the workspace where the same person is only a member. No reload:
  // the capability set re-derives from the same /me answer, and the links must
  // leave the accessibility tree — not merely dim.
  await switchWorkspace(page, MEMBER_WORKSPACE_NAME);
  await expect(nav.getByRole("link", { name: "Members" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Audit log" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "API keys" })).toBeVisible();

  // And back: a promotion re-gates just as live as a demotion.
  await switchWorkspace(page, OWNER_WORKSPACE_NAME);
  await expect(nav.getByRole("link", { name: "Members" })).toBeVisible();
});

test("a member deep-linking into an admin section gets the denied state, not a broken page", async ({
  page,
}) => {
  await routeApiThroughMsw(page);
  await signInSeeded(page);

  await page.goto("/settings/api-keys");
  await expect(page.getByRole("heading", { name: "API keys", level: 1 })).toBeVisible();
  await switchWorkspace(page, MEMBER_WORKSPACE_NAME);

  // The link is gone, but the URL still exists — hiding an affordance is UX,
  // not access control, and the page's own gate has to hold on a direct visit.
  // Each screen words its own denial; the shared sentence is the fix ("ask a
  // workspace admin"), so that is the stable thing to assert alongside a
  // screen-specific fragment.
  const booted = bootRefresh(page);
  await page.goto("/settings/audit");
  await booted;

  await expect(page.getByText(/ask a workspace admin/i)).toBeVisible();

  await page.goto("/settings/members");
  await expect(page.getByText("You don't have access to the member list")).toBeVisible();
  await expect(page.getByText(/ask a workspace admin/i)).toBeVisible();
});

test("a member still reads the API-key list but is offered no create or revoke", async ({
  page,
}) => {
  await routeApiThroughMsw(page);
  await signInSeeded(page);

  await page.goto("/settings/api-keys");
  await expect(page.getByRole("heading", { name: "API keys", level: 1 })).toBeVisible();
  await switchWorkspace(page, MEMBER_WORKSPACE_NAME);

  // GET /api-keys admits every role; the mutations are admin-gated, so the
  // affordances must be absent — unmounted, not disabled.
  await expect(page.getByRole("heading", { name: "API keys", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: /new api key/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /revoke/i })).toHaveCount(0);
});
