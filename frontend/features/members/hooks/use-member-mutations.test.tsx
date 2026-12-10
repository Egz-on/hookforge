import { renderHook, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useInvitations } from "@/features/invitations/hooks/use-invitations";
import { setAccessGrant } from "@/lib/api/access-token";
import { resetActiveWorkspaceForTests, setActiveWorkspace } from "@/lib/api/active-workspace";
import { createInvitationRow } from "@/mocks/fixtures/invitations";
import {
  SEEDED_USER,
  createInvitedUser,
  issueTokenPair,
  type MockUser,
} from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";
import { Harness } from "@/tests/harness";

import { useMembers } from "./use-members";
import { useRemoveMember } from "./use-remove-member";
import { useUpdateMemberRole } from "./use-update-member-role";

/**
 * Role change and removal — the two optimistic mutations whose failure path is
 * the point. The roster is contended state (another admin can be editing it),
 * so a refusal has to put the row back exactly as it was, with the backend's
 * own sentence beside it.
 *
 * Real minted tokens rather than the harness string, because these handlers
 * verify the bearer — see `use-members.test.tsx`.
 */

const WORKSPACE_ID = SEEDED_USER.workspaceId;

function authenticateAs(userId: string): void {
  const pair = issueTokenPair(userId);
  setAccessGrant({ token: pair.access_token, expiresAt: Date.now() + pair.expires_in * 1000 });
}

let grace: MockUser;

beforeEach(() => {
  authenticateAs(SEEDED_USER.userId);
  // The ambient selection the cache snapshots stamp their rows with — without
  // it a rollback cannot tell "same workspace" from "switched away".
  setActiveWorkspace(WORKSPACE_ID);
  // A second member to mutate — the store resets after every test, so the
  // fixed address cannot collide with itself.
  grace = createInvitedUser("grace@hookforge.dev", "signal-room-2026", WORKSPACE_ID, "member");
});

afterEach(resetActiveWorkspaceForTests);

async function withHooks() {
  const view = renderHook(
    () => ({
      update: useUpdateMemberRole(WORKSPACE_ID),
      remove: useRemoveMember(WORKSPACE_ID),
      members: useMembers(WORKSPACE_ID),
      invitations: useInvitations(WORKSPACE_ID),
    }),
    { wrapper: Harness },
  );

  await waitFor(() => expect(view.result.current.members.isLoading).toBe(false));
  await waitFor(() => expect(view.result.current.invitations.isLoading).toBe(false));
  return view;
}

function roleOf(view: Awaited<ReturnType<typeof withHooks>>, userId: string): string | undefined {
  return view.result.current.members.members.find((member) => member.userId === userId)?.role;
}

describe("useUpdateMemberRole", () => {
  it("swaps the role optimistically and names the row in pendingId", async () => {
    const view = await withHooks();

    // Held open, so the promoted role below can only be the optimistic write.
    server.use(
      http.patch(
        "*/api/v1/workspaces/:workspaceId/members/:userId",
        () => new Promise<never>(() => undefined),
      ),
    );

    view.result.current.update.update(grace.userId, "admin");

    await waitFor(() => expect(roleOf(view, grace.userId)).toBe("admin"));
    // The one row that asked shows the wait; its neighbours stay quiet.
    expect(view.result.current.update.pendingId).toBe(grace.userId);
  });

  it("persists the change through the real handler", async () => {
    const view = await withHooks();

    view.result.current.update.update(grace.userId, "admin");

    await waitFor(() => expect(view.result.current.update.isPending).toBe(false));
    await waitFor(() => expect(roleOf(view, grace.userId)).toBe("admin"));
    expect(view.result.current.update.pendingId).toBeNull();
  });

  it("puts the role back when the owner guard refuses, and shows the backend's sentence", async () => {
    const view = await withHooks();

    // The *real* handler: the owner is untouchable, and meeting the 409 means
    // the UI and the backend disagreed about who the owner is.
    view.result.current.update.update(SEEDED_USER.userId, "admin");

    await waitFor(() => expect(screen.getByText("Could not change the role")).toBeInTheDocument());
    expect(roleOf(view, SEEDED_USER.userId)).toBe("owner");
    expect(
      screen.getByText("The workspace owner cannot be removed, demoted, or reassigned"),
    ).toBeInTheDocument();
  });

  it("rolls back on the 403 a role change races into", async () => {
    const view = await withHooks();

    server.use(
      http.patch("*/api/v1/workspaces/:workspaceId/members/:userId", () =>
        HttpResponse.json(
          {
            detail: "This action requires the 'admin' role or higher",
            code: "InsufficientRoleError",
          },
          { status: 403 },
        ),
      ),
    );

    view.result.current.update.update(grace.userId, "admin");

    await waitFor(() => expect(view.result.current.update.isPending).toBe(false));
    expect(roleOf(view, grace.userId)).toBe("member");
    expect(screen.getByText("Could not change the role")).toBeInTheDocument();
  });

  it("does not roll back after the user switched workspaces mid-flight", async () => {
    const view = await withHooks();

    // The refusal is held until the test says so — the switch has to land
    // between the optimistic write and the error.
    let refuse!: () => void;
    server.use(
      http.patch(
        "*/api/v1/workspaces/:workspaceId/members/:userId",
        () =>
          new Promise<Response>((resolve) => {
            refuse = () =>
              resolve(
                HttpResponse.json(
                  {
                    detail: "This action requires the 'admin' role or higher",
                    code: "InsufficientRoleError",
                  },
                  { status: 403 },
                ),
              );
          }),
      ),
    );

    view.result.current.update.update(grace.userId, "admin");
    await waitFor(() => expect(roleOf(view, grace.userId)).toBe("admin"));

    // The switch lands while the PATCH is in flight. The list key is
    // workspace-unscoped, so an unguarded rollback would restore the *old*
    // workspace's roster into what is now the new workspace's cache entry.
    setActiveWorkspace("7f4f8f6e-0000-4000-8000-000000000000");
    refuse();

    await waitFor(() => expect(view.result.current.update.isPending).toBe(false));
    expect(screen.queryByText("Could not change the role")).not.toBeInTheDocument();
    // The snapshot belongs to a workspace that is no longer active, so the
    // restore is a no-op and the old workspace does not raise a toast in the new one.
    expect(roleOf(view, grace.userId)).toBe("admin");
  });
});

describe("useRemoveMember", () => {
  it("removes the row immediately and takes their pending invitations with it", async () => {
    // A live invitation for the same address — the removal cascade's target.
    createInvitationRow(WORKSPACE_ID, "grace@hookforge.dev", "member");

    const view = await withHooks();
    await waitFor(() =>
      expect(
        view.result.current.invitations.invitations.some(
          (invitation) => invitation.email === "grace@hookforge.dev",
        ),
      ).toBe(true),
    );

    view.result.current.remove.remove(grace.userId);

    await waitFor(() =>
      expect(
        view.result.current.members.members.some((member) => member.userId === grace.userId),
      ).toBe(false),
    );

    // The cascade, observed end to end: the handler deleted the invitation
    // rows and the hook's second invalidation refetched them away.
    await waitFor(() =>
      expect(
        view.result.current.invitations.invitations.some(
          (invitation) => invitation.email === "grace@hookforge.dev",
        ),
      ).toBe(false),
    );
    expect(screen.getByText("Member removed")).toBeInTheDocument();
  });

  it("puts the row back when the removal is refused", async () => {
    const view = await withHooks();
    const before = view.result.current.members.members.map((member) => member.userId);

    server.use(
      http.delete("*/api/v1/workspaces/:workspaceId/members/:userId", () =>
        HttpResponse.json(
          {
            detail: "This action requires the 'admin' role or higher",
            code: "InsufficientRoleError",
          },
          { status: 403 },
        ),
      ),
    );

    view.result.current.remove.remove(grace.userId);

    await waitFor(() => expect(view.result.current.remove.isPending).toBe(false));
    expect(view.result.current.members.members.map((member) => member.userId)).toEqual(before);
    expect(screen.getByText("Could not remove the member")).toBeInTheDocument();
  });
});
