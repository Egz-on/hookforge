import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setAccessGrant } from "@/lib/api/access-token";
import type { ErrorBodyDto } from "@/lib/api/dto";
import { SEEDED_USER, issueTokenPair } from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";
import { Harness } from "@/tests/harness";

import { AuditScreen } from "./audit-screen";

/**
 * The screen against the real mock handlers: the capability gate, the 403 the
 * server answers a demoted admin with, the URL-fed empty state, and the
 * select-a-row → detail-panel wiring the virtualised table externalises.
 *
 * Navigation and the workspace context are mocked at their module seams — the
 * assertions are about what this screen renders and asks for, not about Next's
 * router or the `/me` round-trip the real providers would drag in.
 */

const state = vi.hoisted(() => ({
  search: "",
  replace: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: state.replace,
    push: state.push,
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/settings/audit",
  useSearchParams: () => new URLSearchParams(state.search),
}));

const workspace = vi.hoisted(() => ({
  workspaceId: "c72b04f9-1d63-4e8a-b095-6f3d81a7c250" as string | null,
  capabilities: new Set<string>(["audit.read"]),
}));

vi.mock("@/features/auth/providers/workspace-provider", () => ({
  useCurrentWorkspace: () => ({
    workspaceId: workspace.workspaceId,
    workspaces: [],
    role: "owner",
    capabilities: workspace.capabilities,
    setWorkspace: () => undefined,
  }),
}));

/** A decodable token — the audit handler runs the full 401 → 404 → 403 chain. */
function authenticateAsSeededOwner(): void {
  setAccessGrant({
    token: issueTokenPair(SEEDED_USER.userId).access_token,
    expiresAt: Date.now() + 900_000,
  });
}

beforeEach(() => {
  authenticateAsSeededOwner();
  workspace.workspaceId = SEEDED_USER.workspaceId;
  workspace.capabilities = new Set(["audit.read"]);
  state.search = "";
  state.replace.mockClear();

  // jsdom has no layout, and an unmeasured scroll container makes the
  // virtualised table mount zero rows. react-virtual measures through
  // `offsetWidth`/`offsetHeight`, so one stubbed pair — the container's real
  // CSS size — is all it needs to open a window.
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(560);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(900);
});

function renderScreen() {
  return render(
    <Harness>
      <AuditScreen />
    </Harness>,
  );
}

describe("AuditScreen", () => {
  it("renders the seeded ledger newest-first", async () => {
    renderScreen();

    const table = await screen.findByRole("table", { name: "Audit log" });
    // Five seeded rows plus the header row — the ARIA count is the table's.
    expect(table).toHaveAttribute("aria-rowcount", "6");

    // Newest first: the pending invitation to Dana tops the ledger.
    const firstRow = screen.getAllByRole("row")[1]!;
    expect(firstRow).toHaveTextContent("invitation.created");
  });

  it("denies the route to a role without audit.read — and asks nothing of the API", async () => {
    workspace.capabilities = new Set();
    let requested = false;
    server.use(
      http.get("*/api/v1/workspaces/:workspaceId/audit-logs", () => {
        requested = true;
        return HttpResponse.json([]);
      }),
    );

    renderScreen();

    expect(await screen.findByText("You don't have access to this")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    // The gate saves the round-trip a 403 would only bounce.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requested).toBe(false);
  });

  /**
   * The stale-gate case: capabilities said yes (an old `/me`), the server said
   * no. The screen must land on the same calm denied state, not the red error
   * surface — to the person reading, the two denials are one fact.
   */
  it("renders the denied state when the server answers 403", async () => {
    server.use(
      http.get("*/api/v1/workspaces/:workspaceId/audit-logs", () =>
        HttpResponse.json(
          {
            detail: "This action requires the 'admin' role or higher",
            code: "InsufficientRoleError",
          } satisfies ErrorBodyDto,
          { status: 403 },
        ),
      ),
    );

    renderScreen();

    expect(await screen.findByText("You don't have access to this")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("offers a clear action on an empty filtered view, and clears through the URL", async () => {
    const user = userEvent.setup();
    // A verb the seeded ledger never wrote — a filter that matches nothing.
    state.search = "action=invitation.revoked";

    renderScreen();

    const title = await screen.findByText("No matching audit entries");
    // Scoped to the empty state: the filter bar offers its own identically
    // named clear — same action, so the reader is never wrong, but the query
    // has to pick one.
    const emptyState = title.closest("div")!;
    await user.click(within(emptyState).getByRole("button", { name: "Clear filters" }));

    // Clearing is a URL write, not a state write — back to the bare path.
    expect(state.replace).toHaveBeenCalledWith("/settings/audit", { scroll: false });
  });

  it("opens the detail panel for a selected row and closes it again", async () => {
    const user = userEvent.setup();
    renderScreen();

    await screen.findByRole("table", { name: "Audit log" });
    const firstRow = screen.getAllByRole("row")[1]!;
    await user.click(within(firstRow).getByRole("button"));

    const panel = screen.getByRole("region", { name: "Audit entry details" });
    // The metadata the row cannot show — rendered as escaped JSON text.
    expect(panel).toHaveTextContent('"email": "dana@hookforge.dev"');
    expect(within(firstRow).getByRole("button")).toHaveAttribute("aria-expanded", "true");

    await user.click(within(panel).getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Audit entry details" })).not.toBeInTheDocument(),
    );

    // Closing unmounts the panel with the Close button focused — removal fires
    // no blur, so the screen has to hand focus somewhere on purpose. The origin
    // row's disclosure (found by its data-entry-id) is where reading resumes.
    expect(within(firstRow).getByRole("button")).toHaveFocus();
  });
});
