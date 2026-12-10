import { expect, test, type Page } from "@playwright/test";

import { invitationTokenFor, listInvitationRows } from "@/mocks/fixtures/invitations";
import { SEEDED_USER } from "@/mocks/fixtures/users";

import { logIn, userMenuTrigger, visit } from "./auth";
import { routeApiThroughMsw, startMockApi, stopMockApi } from "./mock-api";

/**
 * The members surface, end to end — invite, accept, promote, remove — against
 * a production build and the same MSW fixtures the unit suite uses.
 *
 * These specs sign in as the SEEDED user rather than registering, and that is
 * a hard constraint of the split-brain mock topology, not a convenience.
 * Registration happens through the BFF, which runs inside the *Next server*
 * process and writes its MSW store there; the page's direct `/api/v1` calls
 * are bridged into *this* spec process's store by `routeApiThroughMsw`. The
 * Phase 3 handlers never looked a caller up, so the divergence was invisible —
 * but the members routes verify membership, and a freshly registered owner
 * simply does not exist in the store that answers them (a guaranteed 404
 * "Workspace not found"). `SEEDED_USER` is seeded identically, ids and all, in
 * both processes at module load, which makes it the one identity both stores
 * agree about.
 *
 * The accept flow needs the raw token, which production puts in an email and
 * nowhere else. The fixtures' documented bridge is the deterministic
 * derivation `inv-tok-<invitation id>`: the spec process shares the store the
 * page talks to, so the invitation the UI just created is readable right here
 * via `listInvitationRows`, and its emailed link is constructible from its id.
 */

test.beforeAll(startMockApi);
test.afterAll(stopMockApi);

const WORKSPACE_ID = SEEDED_USER.workspaceId;

/**
 * Unique per worker and per test — the invitation store resets per worker
 * process, but tests in one file may share a worker, and no assertion here is
 * allowed to count rows it did not create.
 */
let minted = 0;
function inviteEmail(): string {
  minted += 1;
  return `invitee-${process.pid}-${minted}@hookforge.test`;
}

async function openMembers(page: Page): Promise<void> {
  await routeApiThroughMsw(page);
  await visit(page, "/login");
  await logIn(page, {
    email: SEEDED_USER.email,
    password: SEEDED_USER.password,
    workspaceName: "Analytical Engine",
  });
  await expect(userMenuTrigger(page)).toBeVisible();

  await page.goto("/settings/members");
  await expect(page.getByRole("heading", { name: "Members", level: 1 })).toBeVisible();
}

/** Sends an invitation through the dialog and waits for its pending row. */
async function invite(page: Page, email: string, role: "Admin" | "Member" | "Viewer") {
  await page.getByRole("button", { name: "Invite member" }).click();

  const dialog = page.getByRole("dialog", { name: "Invite a member" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByLabel("Role").selectOption({ label: role });
  await dialog.getByRole("button", { name: "Send invitation" }).click();

  const row = page.getByRole("row").filter({ hasText: email });
  await expect(row).toBeVisible();
  return row;
}

test("the roster marks exactly one row You, wearing the Owner badge and offering no Remove", async ({
  page,
}) => {
  await openMembers(page);

  await expect(page.getByText("You", { exact: true })).toHaveCount(1);

  const ownRow = page.getByRole("row").filter({ has: page.getByText("You", { exact: true }) });
  await expect(ownRow.getByText("Owner")).toBeVisible();
  await expect(ownRow.getByRole("button", { name: /Remove member/ })).toHaveCount(0);
  // No role picker either — the single-owner guard is the whole row.
  await expect(ownRow.getByRole("combobox")).toHaveCount(0);
});

test("an invitation appears as a Pending row and dies by revoke, permanently", async ({ page }) => {
  await openMembers(page);
  const email = inviteEmail();

  const row = await invite(page, email, "Viewer");
  await expect(row.getByText("Pending")).toBeVisible();

  await row.getByRole("button", { name: `Revoke the invitation for ${email}` }).click();
  const confirm = page.getByRole("alertdialog", { name: "Revoke this invitation?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Revoke invitation" }).click();

  await expect(page.getByRole("row").filter({ hasText: email })).toHaveCount(0);

  // A reload proves the delete reached the store, not just the cache.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Members", level: 1 })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: email })).toHaveCount(0);
});

test("the full member lifecycle: accept from the emailed link, promote, remove", async ({
  page,
}) => {
  await openMembers(page);
  const email = inviteEmail();

  // 1. Invite through the UI, then read the row the store now holds — the
  //    spec process and the page share it via the route bridge.
  await invite(page, email, "Member");
  const invitation = listInvitationRows(WORKSPACE_ID).find((row) => row.email === email);
  expect(invitation).toBeDefined();

  // 2. Accept from spec code, the way the emailed link would: the public
  //    endpoint, the derived token, a first-time password. The 200 names the
  //    workspace and the new member; it mints no session.
  const accepted = await fetch("http://127.0.0.1/api/v1/invitations/accept", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      token: invitationTokenFor(invitation!.id),
      password: "signal-room-2026",
    }),
  });
  expect(accepted.status).toBe(200);
  const membership = (await accepted.json()) as { user_id: string; workspace_id: string };
  expect(membership.workspace_id).toBe(WORKSPACE_ID);

  const short = membership.user_id.split("-")[0]!;

  // 3. The new member is on the roster after a reload.
  await page.reload();
  const memberRow = page.getByRole("row").filter({ hasText: short });
  await expect(memberRow).toBeVisible();

  // 4. Promote them from the row. The select is controlled by the cached row,
  //    so the value flipping without a reload IS the optimistic write.
  const select = memberRow.getByRole("combobox", { name: `Change role for member ${short}` });
  await select.selectOption("admin");
  await expect(select).toHaveValue("admin");

  // …and it survives a reload, which proves the PATCH reached the store.
  await page.reload();
  await expect(page.getByRole("combobox", { name: `Change role for member ${short}` })).toHaveValue(
    "admin",
  );

  // 5. Remove them behind the confirm. The row goes, and the redeemed
  //    invitation row for the same address goes with it — the cascade.
  await page.getByRole("button", { name: `Remove member ${short}` }).click();
  const confirm = page.getByRole("alertdialog", { name: "Remove this member?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Remove member" }).click();

  await expect(page.getByRole("row").filter({ hasText: short })).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: email })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Members", level: 1 })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: short })).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: email })).toHaveCount(0);
});

test("the invite dialog works with no mouse at all, and Escape hands focus back", async ({
  page,
}) => {
  await openMembers(page);
  const email = inviteEmail();

  // Reached by keyboard rather than clicked, which is the point of the case.
  const trigger = page.getByRole("button", { name: "Invite member" });
  await trigger.focus();
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog", { name: "Invite a member" });
  await expect(dialog).toBeVisible();
  // Focus lands inside the trap (Radix takes the first tabbable — the close
  // button in this DialogContent), never behind the dialog.
  await expect(dialog.locator(":focus")).toHaveCount(1);

  // Escape closes and the trigger takes focus back — the keyboard user is
  // returned exactly where they left.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  // Round two, all the way through: email → role → submit. The field is
  // focused rather than tabbed to from the close button, the same discipline
  // the endpoints keyboard spec uses — the assertions after it are the pure
  // keyboard path.
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Email").focus();
  await page.keyboard.type(email);
  await page.keyboard.press("Tab");
  await expect(dialog.getByLabel("Role")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Send invitation" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(page.getByRole("row").filter({ hasText: email })).toBeVisible();
});
