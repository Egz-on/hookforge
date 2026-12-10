import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { THEME_STORAGE_KEY } from "@/features/theme/theme-script";
import {
  INVITATION_IDS,
  createInvitationRow,
  invitationTokenFor,
} from "@/mocks/fixtures/invitations";
import { SEEDED_USER, createUser, listWorkspaceMembers } from "@/mocks/fixtures/users";

import { signIn } from "./auth";
import { routeApiThroughMsw, startMockApi, stopMockApi } from "./mock-api";

/**
 * The public invite-accept route, end to end — the one flow whose visitor has
 * no session, no workspace and possibly no account.
 *
 * A cartography note this file depends on: there are TWO mock stores in an e2e
 * run. The Next server process carries one (via `instrumentation.ts`) and it
 * answers the BFF session routes — register, login, refresh, `/me`. The spec
 * process carries the other (`startMockApi` + `routeApiThroughMsw`) and it
 * answers every direct `/api/v1` call a page makes, including the accept POST.
 * A user registered through the UI therefore exists only in the *server's*
 * store, which the spec cannot read. So the round trip below registers the
 * owner through the UI for the journey's sake, then mirrors the same account
 * into the spec-side store with `createUser` — that mirror is what mints the
 * workspace id the invitation, the accept handler and the membership assert
 * all share. Unique pid+counter emails keep the never-reset auth directory
 * collision-free, per `auth.ts`.
 *
 * Fixture rows (`pendingDana`, `expiredMiriam`) are used only where redemption
 * cannot consume them: an earlier spec file in this worker may have accepted
 * Dana's invite and left `dana@` behind as a *user* (the auth store is
 * deliberately never reset), which would flip the missing-password 422 into an
 * idempotent 200. Rows this file needs pristine are minted fresh instead.
 */

test.beforeAll(startMockApi);
test.afterAll(stopMockApi);

/** Comfortably past the backend's eight-character minimum. */
const PASSWORD = "signal-room-2026";

const ACCEPTED_COPY = "Invitation accepted. Sign in to open the workspace.";

let minted = 0;

/** A fresh invitee every time — see the auth-store note in the header. */
function inviteeEmail(): string {
  minted += 1;
  return `e2e-invitee-${process.pid}-${minted}@hookforge.test`;
}

/**
 * The invite page mounts no `SessionProvider`, so `visit()`'s boot-refresh
 * signal does not exist here. `networkidle` is reachable instead — the route
 * fires no API calls until the accept button is pressed, and it is a public
 * page with no dead-route RSC prefetches — and it is also the hydration proof
 * this spec needs: filling a controlled input before React has taken the page
 * over is a keystroke thrown away.
 */
async function openInvite(page: Page, token: string): Promise<void> {
  await page.goto(`/invite/${encodeURIComponent(token)}`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "You're invited", level: 1 })).toBeVisible();
}

test("an invited teammate joins through the emailed link, end to end", async ({
  page,
  browser,
}) => {
  await routeApiThroughMsw(page);
  const credentials = await signIn(page);

  // The two-store bridge (see header): mirror the UI-registered owner into the
  // spec-side store, which is the store the accept POST will actually hit.
  const owner = createUser(credentials.email, credentials.password, credentials.workspaceName);
  const email = inviteeEmail();
  const invitation = createInvitationRow(owner.workspaceId, email, "member");
  const token = invitationTokenFor(invitation.id);

  // A fresh context: the invitee is not the owner, holds no cookies, and the
  // page must work exactly as cold as the emailed link finds it.
  const inviteeContext = await browser.newContext();
  const invitePage = await inviteeContext.newPage();
  const requested = await routeApiThroughMsw(invitePage);

  await openInvite(invitePage, token);

  const password = invitePage.getByLabel("Password");
  await password.fill(PASSWORD);
  await expect(password).toHaveValue(PASSWORD);
  await invitePage.getByRole("button", { name: "Accept invitation" }).click();

  await expect(invitePage.getByText(ACCEPTED_COPY)).toBeVisible();
  // The joined role, as plain text on the success panel.
  await expect(invitePage.getByText("member", { exact: true })).toBeVisible();

  // The accept POST really went out — and it is the only place the token was
  // allowed to travel, so no recorded API URL may carry it.
  expect(requested.some((url) => new URL(url).pathname === "/api/v1/invitations/accept")).toBe(
    true,
  );
  for (const url of requested) {
    expect(url).not.toContain(token);
  }

  // The token's one legal residue is the address-bar path the emailed link put
  // it in. The *page* must not echo it: not in the visible text, not in any
  // element attribute. (Next's flight payload necessarily carries the route
  // param inside an inline script, the same way the URL bar does — script
  // *text* is excluded here for exactly that reason; what is asserted is that
  // nothing this app rendered repeats the credential.)
  expect(new URL(invitePage.url()).pathname).toBe(`/invite/${token}`);
  expect(await invitePage.locator("body").innerText()).not.toContain(token);
  const attributeLeak = await invitePage.evaluate((needle) => {
    for (const element of Array.from(document.querySelectorAll("*"))) {
      for (const attribute of Array.from(element.attributes)) {
        if (attribute.value.includes(needle)) return `${element.tagName}[${attribute.name}]`;
      }
    }
    return null;
  }, token);
  expect(attributeLeak).toBeNull();

  // Spec-side proof that the membership now exists in the store the accept
  // handler wrote — the owner and the invitee, in the same workspace.
  const members = listWorkspaceMembers(owner.workspaceId);
  expect(members.some((record) => record.user.email === email)).toBe(true);

  // The 200 minted no session; the promised next step is the login page.
  await invitePage.getByRole("link", { name: "Sign in" }).click();
  await expect(invitePage).toHaveURL(/\/login$/);

  await inviteeContext.close();
});

test("an expired invitation says so after the accept attempt", async ({ page }) => {
  await routeApiThroughMsw(page);

  // The permanently-expired fixture row: redemption can never consume it (the
  // 410 wins before any user lookup), so sharing it across specs is safe.
  await openInvite(page, invitationTokenFor(INVITATION_IDS.expiredMiriam));
  await page.getByRole("button", { name: "Accept invitation" }).click();

  await expect(page.getByText("This invitation has expired. Ask for a new one.")).toBeVisible();
  // Terminal: the form is gone, because retrying a dead token would be a lie.
  await expect(page.getByLabel("Password")).toHaveCount(0);
});

test("a token nothing resolves reads as invalid, not as an error page", async ({ page }) => {
  await routeApiThroughMsw(page);

  await openInvite(page, "not-a-real-token");
  await page.getByRole("button", { name: "Accept invitation" }).click();

  await expect(
    page.getByText("This invitation link isn't valid. It may have been revoked."),
  ).toBeVisible();
  await expect(page.getByLabel("Password")).toHaveCount(0);
});

test("a brand-new invitee cannot accept without a password — the backend's sentence lands on the field", async ({
  page,
}) => {
  await routeApiThroughMsw(page);

  // Minted fresh rather than using `pendingDana` — see the header: dana may
  // already exist as a user in this worker, which would 200 instead of 422.
  const invitation = createInvitationRow(SEEDED_USER.workspaceId, inviteeEmail(), "viewer");
  await openInvite(page, invitationTokenFor(invitation.id));

  await page.getByRole("button", { name: "Accept invitation" }).click();

  await expect(page.getByText("A password is required to create your account")).toBeVisible();
  // Fixable failure: the form stays up, the invitation is unconsumed.
  await expect(page.getByLabel("Password")).toBeVisible();
});

/** WCAG 2.1 AA, the level the phase plan commits to — same gate as `a11y.spec.ts`. */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const BLOCKING = new Set(["serious", "critical"]);

for (const theme of ["dark", "light"] as const) {
  test(`the invite form has no blocking axe violations in the ${theme} theme`, async ({ page }) => {
    // Seeded through the same storage key the boot script reads, before the
    // first navigation, so axe measures the palette that was actually painted.
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
      THEME_STORAGE_KEY,
      theme,
    ] as const);
    await routeApiThroughMsw(page);

    // Any token renders the form state — validity is only learned on accept.
    await openInvite(page, "axe-sweep-token");

    await expect(page.locator(`html[data-theme="${theme}"]`)).toBeAttached();
    await expect(page).toHaveTitle(/\S/);
    // Fonts change glyph widths; entrance animations blend opacity into axe's
    // contrast math. Settle both, the same discipline `a11y.spec.ts` records.
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((animation) => {
            if (!(animation.timeline instanceof DocumentTimeline)) return false;
            const timing = animation.effect?.getTiming();
            return timing !== undefined && timing.iterations !== Infinity;
          })
          .map((animation) => animation.finished.catch(() => undefined)),
      ),
    );

    const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    const blocking = results.violations.filter((violation) => BLOCKING.has(violation.impact ?? ""));

    expect(blocking.map((violation) => `${violation.id}: ${violation.help}`).join("\n")).toBe("");
  });
}
