import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WorkspaceProvider } from "@/features/auth/providers/workspace-provider";
import { setAccessGrant } from "@/lib/api/access-token";
import { resetActiveWorkspaceForTests } from "@/lib/api/active-workspace";
import type { WorkspaceSummary } from "@/lib/domain/session";
import { SEEDED_USER, createInvitedUser, issueTokenPair } from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";
import { Harness } from "@/tests/harness";

import { MembersScreen } from "./members-screen";

/**
 * The screen against the real MSW backend: the RBAC gate, the invite flow end
 * to end, the role change, and the removal behind its confirm. The session is
 * faked the way `use-permissions.test.tsx` fakes it — the gate reads the
 * *selected* workspace's role and this file needs to play both an owner and a
 * member — while the real `WorkspaceProvider` derives the capabilities from
 * it. Everything below — hooks, cache, handlers — is the production stack.
 */

const session = vi.hoisted(() => ({
  workspaces: [] as readonly WorkspaceSummary[],
  userId: "" as string | null,
}));

vi.mock("@/features/auth/providers/session-provider", () => ({
  useSession: () => ({
    workspaces: session.workspaces,
    session: session.userId === null ? null : { userId: session.userId },
  }),
}));

function workspaceAs(role: WorkspaceSummary["role"]): WorkspaceSummary[] {
  // The seeded workspace's id, so the handlers resolve the membership the
  // minted token claims; the *role* here drives only the UI's gate.
  return [{ id: SEEDED_USER.workspaceId, name: "Analytical Engine", role }];
}

beforeEach(() => {
  const pair = issueTokenPair(SEEDED_USER.userId);
  setAccessGrant({ token: pair.access_token, expiresAt: Date.now() + pair.expires_in * 1000 });
  session.workspaces = workspaceAs("owner");
  session.userId = SEEDED_USER.userId;
});

afterEach(resetActiveWorkspaceForTests);

function Providers({ children }: { children: ReactNode }) {
  return (
    <Harness>
      <WorkspaceProvider>{children}</WorkspaceProvider>
    </Harness>
  );
}

async function renderScreen() {
  const view = render(<MembersScreen />, { wrapper: Providers });
  // The seeded owner's short id — once it is on screen, the roster is loaded.
  await screen.findByText("3d9a5c17");
  return view;
}

describe("MembersScreen", () => {
  it("shows the roster with the signed-in owner marked You and locked", async () => {
    await renderScreen();

    expect(screen.getByRole("heading", { name: "Members", level: 1 })).toBeInTheDocument();

    const ownRow = screen.getByText("3d9a5c17").closest("tr")!;
    expect(within(ownRow).getByText("You")).toBeInTheDocument();
    expect(within(ownRow).getByText("Owner")).toBeInTheDocument();
    // The single-owner guard is a row fact: nothing on this row can be pressed.
    expect(within(ownRow).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(ownRow).queryByRole("button", { name: /Remove/ })).not.toBeInTheDocument();
  });

  it("computes the invitation pills from the clock — the seeded rows split", async () => {
    await renderScreen();

    // dana's fixture stays pending for years; miriam's expired in June.
    expect(await screen.findByText("Pending")).toBeInTheDocument();
    expect(await screen.findByText("Expired")).toBeInTheDocument();
  });

  it("invites a member end to end against the mock backend", async () => {
    const user = userEvent.setup();
    await renderScreen();

    await user.click(screen.getByRole("button", { name: "Invite member" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Email/), "newbie@hookforge.dev");
    await user.selectOptions(screen.getByLabelText(/Role/), "viewer");
    await user.click(screen.getByRole("button", { name: "Send invitation" }));

    // The dialog closes on the 201, and the refetched list carries the row.
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByText("newbie@hookforge.dev")).toBeInTheDocument();
    expect(screen.getByText("Invitation sent")).toBeInTheDocument();
  });

  it("revokes an invitation behind an explicit confirm", async () => {
    const user = userEvent.setup();
    await renderScreen();
    await screen.findByText("dana@hookforge.dev");

    // `.*` where the browser has a space: jsdom trims the VisuallyHidden
    // suffix's leading space out of the accessible name.
    await user.click(
      screen.getByRole("button", { name: /Revoke.*the invitation for dana@hookforge\.dev/ }),
    );
    await user.click(screen.getByRole("button", { name: "Revoke invitation" }));

    await waitFor(() => expect(screen.queryByText("dana@hookforge.dev")).not.toBeInTheDocument());
    expect(screen.getByText("Invitation revoked")).toBeInTheDocument();
  });

  it("changes a member's role from the row, optimistically", async () => {
    const grace = createInvitedUser(
      "grace@hookforge.dev",
      "signal-room-2026",
      SEEDED_USER.workspaceId,
      "member",
    );
    const label = `Change role for member ${grace.userId.split("-")[0]}`;

    const user = userEvent.setup();
    await renderScreen();

    const select = await screen.findByRole("combobox", { name: label });
    await user.selectOptions(select, "admin");

    // The select is controlled by the cached row, so the value flipping is the
    // optimistic write — and it stays flipped once the PATCH confirms.
    await waitFor(() => expect(select).toHaveValue("admin"));
    await waitFor(() => expect(select).not.toBeDisabled());
    expect(select).toHaveValue("admin");
  });

  it("removes a member behind an explicit confirm, cascade included", async () => {
    const grace = createInvitedUser(
      "grace@hookforge.dev",
      "signal-room-2026",
      SEEDED_USER.workspaceId,
      "member",
    );
    const short = grace.userId.split("-")[0]!;

    const user = userEvent.setup();
    await renderScreen();
    await screen.findByText(short);

    await user.click(screen.getByRole("button", { name: new RegExp(`Remove.*member ${short}`) }));
    await user.click(screen.getByRole("button", { name: "Remove member" }));

    await waitFor(() => expect(screen.queryByText(short)).not.toBeInTheDocument());
    expect(screen.getByText("Member removed")).toBeInTheDocument();
  });

  it("denies the page to a role without members.read, and asks nothing of the server", async () => {
    session.workspaces = workspaceAs("member");

    render(<MembersScreen />, { wrapper: Providers });

    expect(screen.getByText("You don't have access to the member list")).toBeInTheDocument();
    expect(screen.getByText(/members\.read/)).toBeInTheDocument();
    // The gate disabled the queries: no roster, no invite affordance.
    expect(screen.queryByText("3d9a5c17")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Invite member" })).not.toBeInTheDocument();
  });

  it("falls to the denied state when the server starts refusing mid-session", async () => {
    const forbidden = () =>
      HttpResponse.json(
        {
          detail: "This action requires the 'admin' role or higher",
          code: "InsufficientRoleError",
        },
        { status: 403 },
      );
    server.use(
      http.get("*/api/v1/workspaces/:workspaceId/members", forbidden),
      http.get("*/api/v1/workspaces/:workspaceId/invitations", forbidden),
    );

    render(<MembersScreen />, { wrapper: Providers });

    // The cached role still says owner; the server's 403 wins the render.
    expect(await screen.findByText("You don't have access to the member list")).toBeInTheDocument();
    expect(screen.getByText(/just changed/)).toBeInTheDocument();
  });
});
