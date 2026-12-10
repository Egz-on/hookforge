import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { THEME_STORAGE_KEY } from "@/features/theme/theme-script";
import { seedAuditRows } from "@/mocks/fixtures/audit-logs";
import { SEEDED_USER } from "@/mocks/fixtures/users";

import { DASHBOARD_URL, logIn, userMenuTrigger, visit, type Credentials } from "./auth";
import { routeApiThroughMsw, startMockApi, stopMockApi } from "./mock-api";

/**
 * The audit ledger, end to end: URL-as-state filters over the backend-verbatim
 * vocabulary, offset paging through the virtualised table, and the row →
 * detail-panel handoff.
 *
 * These specs sign in as the **seeded** user rather than registering, against
 * the house rule — deliberately: the audit ledger is seeded *for* the seeded
 * owner's workspace, and a freshly registered workspace has an empty one. The
 * rule's reason is respected instead of its letter: nothing here logs the
 * seeded user out or mutates its memberships, so parallel workers sharing the
 * account never see each other.
 *
 * Row counts are asserted through `aria-rowcount`, not by counting DOM rows:
 * the table is virtualised, so the DOM only ever holds a window — the ARIA
 * attribute is the one place the whole ledger's size is stated, which makes it
 * both the a11y contract and the only stable observable.
 */

test.beforeAll(() => {
  startMockApi();
  /**
   * Sixty rows on top of the five seeded fixtures = 65, so the 50-row first
   * page is full and "Load more" has a second page to fetch. Seeded once per
   * worker (beforeAll), never per test — the store is worker-module state, and
   * per-test seeding would make counts depend on execution order.
   */
  seedAuditRows(SEEDED_USER.workspaceId, 60);
});
test.afterAll(stopMockApi);

/** The five fixture rows plus the bulk seed above. */
const TOTAL_ROWS = 65;
const PAGE_SIZE = 50;

const SEEDED_CREDENTIALS: Credentials = {
  email: SEEDED_USER.email,
  password: SEEDED_USER.password,
  // `logIn` never reads it; the type carries it for the register flow's sake.
  workspaceName: "Analytical Engine",
};

async function openAudit(page: Page, query = ""): Promise<string[]> {
  const requested = await routeApiThroughMsw(page);

  await visit(page, "/login");
  await logIn(page, SEEDED_CREDENTIALS);
  await expect(page).toHaveURL(DASHBOARD_URL);
  await expect(userMenuTrigger(page)).toBeVisible();

  await page.goto(`/settings/audit${query}`);
  await expect(page.getByRole("heading", { name: "Audit log", level: 1 })).toBeVisible();

  return requested;
}

function auditTable(page: Page) {
  return page.getByRole("table", { name: "Audit log" });
}

test("renders the ledger newest-first, one full page at a time", async ({ page }) => {
  await openAudit(page);

  // ARIA's unknown-total sentinel while a next page exists: the 50 loaded
  // rows are a window, not the ledger, and the offset contract has no total.
  await expect(auditTable(page)).toHaveAttribute("aria-rowcount", "-1");

  // Newest first: the July fixtures outrank the May bulk seed, and the newest
  // of them is the pending invitation.
  const firstRow = auditTable(page).getByRole("row").nth(1);
  await expect(firstRow).toContainText("invitation.created");
});

test("filters by action through the URL, and the URL reproduces the view", async ({ page }) => {
  await openAudit(page);

  await page.getByLabel("Action").selectOption("invitation.created");

  await expect(page).toHaveURL(/[?&]action=invitation\.created/);
  // The two seeded invitation.created rows, and nothing else.
  await expect(auditTable(page)).toHaveAttribute("aria-rowcount", "3");
  await expect(auditTable(page).getByRole("row").nth(1)).toContainText("invitation.created");

  // Shareable: a reload rebuilds the narrowed view from the address alone.
  const url = page.url();
  await page.reload();
  await expect(page).toHaveURL(url);
  await expect(page.getByLabel("Action")).toHaveValue("invitation.created");
  await expect(auditTable(page)).toHaveAttribute("aria-rowcount", "3");
});

test("round-trips the backend-verbatim resource value 'workspace_member'", async ({ page }) => {
  await openAudit(page);

  // The option is labelled "Member" — the human word — but the value that
  // travels is the backend's own noun.
  await page.getByLabel("Resource").selectOption({ label: "Member" });

  await expect(page).toHaveURL(/[?&]resource_type=workspace_member/);
  await expect(auditTable(page).getByRole("row").nth(1)).toContainText("member.removed");

  await page.reload();
  await expect(page.getByLabel("Resource")).toHaveValue("workspace_member");
  await expect(page).toHaveURL(/[?&]resource_type=workspace_member/);
});

test("narrows to a date window and writes both bounds to the URL", async ({ page }) => {
  await openAudit(page);

  await page.getByRole("button", { name: "All time" }).click();
  await page.getByLabel("From").fill("2026-07-01");
  await page.getByLabel("To").fill("2026-07-31");
  await page.getByRole("button", { name: "Apply range" }).click();

  await expect(page).toHaveURL(/[?&]from=2026-07-01/);
  await expect(page).toHaveURL(/[?&]to=2026-07-31/);

  // The four July fixtures — the bulk seed lives in May and the fifth fixture
  // in June, so the window is what did the narrowing. The 28 July row is
  // inside it, which is the until-exclusive conversion working: "to the 31st"
  // includes the 31st.
  await expect(auditTable(page)).toHaveAttribute("aria-rowcount", "5");
  await expect(page.getByRole("button", { name: "Jul 1 – Jul 31" })).toBeVisible();
});

test("loads the next offset on demand and says when the ledger is exhausted", async ({ page }) => {
  const requested = await openAudit(page);

  // Unknown-total sentinel while a next page exists (see the first test).
  await expect(auditTable(page)).toHaveAttribute("aria-rowcount", "-1");

  await page.getByRole("button", { name: "Load more" }).click();

  await expect(auditTable(page)).toHaveAttribute("aria-rowcount", String(TOTAL_ROWS + 1));

  // The second page really was the next offset — the app asked the contract
  // for it, rather than rendering something it had baked in.
  const auditRequests = requested.filter((url) => url.includes("/audit-logs"));
  expect(auditRequests.length).toBeGreaterThanOrEqual(2);
  expect(auditRequests.some((url) => url.includes(`offset=${PAGE_SIZE}`))).toBe(true);

  // A short page flips the pager into the end-of-ledger note.
  await expect(page.getByText("That is every entry in this view.")).toBeVisible();
});

test("opens a selected row's detail panel with its metadata as escaped text", async ({ page }) => {
  await openAudit(page, "?action=invitation.created");

  const firstRow = auditTable(page).getByRole("row").nth(1);
  await firstRow.getByRole("button").click();

  await expect(firstRow.getByRole("button")).toHaveAttribute("aria-expanded", "true");

  const panel = page.getByRole("region", { name: "Audit entry details" });
  await expect(panel).toBeVisible();
  // The metadata JSON, rendered as text — quotes and all. If the markup-shaped
  // values in it ever parsed as nodes, this text would not be here to find.
  await expect(panel).toContainText('"email": "dana@hookforge.dev"');
  await expect(panel).toContainText('"role": "member"');

  await panel.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("region", { name: "Audit entry details" })).toBeHidden();
});

/** WCAG 2.1 AA, the level the phase plan commits to; advisory rules stay advisory. */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const BLOCKING = new Set(["serious", "critical"]);

for (const theme of ["dark", "light"] as const) {
  test(`the filtered ledger has no blocking axe violations in the ${theme} theme`, async ({
    page,
  }) => {
    // Seeded through the boot script's own storage key, before any navigation,
    // so axe measures the palette that was actually painted at first load.
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
      THEME_STORAGE_KEY,
      theme,
    ] as const);

    await openAudit(page, "?action=invitation.created");
    await expect(page.locator(`html[data-theme="${theme}"]`)).toBeAttached();
    await expect(page).toHaveTitle(/\S/);
    await page.evaluate(() => document.fonts.ready);
    // Finite, clock-driven animations only: axe folds a mid-fade opacity into
    // its contrast math, and the infinite ones never finish.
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
    const blocking = results.violations.filter(
      (violation) => violation.impact && BLOCKING.has(violation.impact),
    );

    const report = blocking
      .map(
        (violation) =>
          `${violation.id} (${violation.impact}): ${violation.help}\n  ${violation.nodes
            .map((node) => `${node.target.join(" ")} — ${node.failureSummary ?? ""}`)
            .join("\n  ")}`,
      )
      .join("\n\n");

    expect(report, report).toBe("");
  });
}
