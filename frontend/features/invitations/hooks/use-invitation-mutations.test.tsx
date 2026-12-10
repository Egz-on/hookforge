import { renderHook, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAccessGrant } from "@/lib/api/access-token";
import { resetActiveWorkspaceForTests, setActiveWorkspace } from "@/lib/api/active-workspace";
import { INVITATION_IDS } from "@/mocks/fixtures/invitations";
import { SEEDED_USER, issueTokenPair } from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";
import { Harness } from "@/tests/harness";

import { useInvitations } from "./use-invitations";
import { useRevokeInvitation } from "./use-revoke-invitation";
import { useSendInvitation } from "./use-send-invitation";

/**
 * Send and revoke. Sending is deliberately not optimistic — the server names
 * the id and the expiry — so its tests are about the refetch and the field
 * errors; the revoke is optimistic, so its tests are about the rollback.
 */

const WORKSPACE_ID = SEEDED_USER.workspaceId;

function authenticateAsSeededOwner(): void {
  const pair = issueTokenPair(SEEDED_USER.userId);
  setAccessGrant({ token: pair.access_token, expiresAt: Date.now() + pair.expires_in * 1000 });
  // The ambient selection the cache snapshots stamp their rows with — without
  // it a rollback cannot tell "same workspace" from "switched away".
  setActiveWorkspace(WORKSPACE_ID);
}

beforeEach(authenticateAsSeededOwner);
afterEach(resetActiveWorkspaceForTests);

async function withHooks(onSent?: (invitation: unknown) => void) {
  const view = renderHook(
    () => ({
      send: useSendInvitation(WORKSPACE_ID, { onSent }),
      revoke: useRevokeInvitation(WORKSPACE_ID),
      list: useInvitations(WORKSPACE_ID),
    }),
    { wrapper: Harness },
  );

  await waitFor(() => expect(view.result.current.list.isLoading).toBe(false));
  return view;
}

describe("useSendInvitation", () => {
  it("creates the row through the real handler, refetches, and hands back the reference", async () => {
    const onSent = vi.fn();
    const view = await withHooks(onSent);

    view.result.current.send.send({ email: "newbie@hookforge.dev", role: "admin" });

    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    const sent = onSent.mock.calls[0]![0] as {
      id: string;
      email: string;
      role: string;
      expiresAt: Date;
    };
    expect(sent.email).toBe("newbie@hookforge.dev");
    expect(sent.role).toBe("admin");
    expect(sent.expiresAt).toBeInstanceOf(Date);

    // The list holds the server's row — the refetch, not an optimistic insert.
    await waitFor(() =>
      expect(
        view.result.current.list.invitations.some(
          (invitation) => invitation.email === "newbie@hookforge.dev",
        ),
      ).toBe(true),
    );
    expect(screen.getByText("Invitation sent")).toBeInTheDocument();
  });

  it("lands a 422 on the field and holds the toast", async () => {
    // A per-test override rather than a malformed address through the real
    // handler: the wire schema (`invitationCreateSchema`, `z.email()`) refuses
    // a bad address before any HTTP happens, so the server-422 path is only
    // reachable when the two ends drift — which is exactly what this simulates,
    // with the backend's joined `body.<field>` detail verbatim.
    server.use(
      http.post("*/api/v1/workspaces/:workspaceId/invitations", () =>
        HttpResponse.json(
          { detail: "body.email: value is not a valid email address", code: "ValidationError" },
          { status: 422 },
        ),
      ),
    );

    const view = await withHooks();
    view.result.current.send.send({ email: "fine@hookforge.dev", role: "member" });

    await waitFor(() =>
      expect(view.result.current.send.fieldErrors.email).toBe("value is not a valid email address"),
    );
    expect(screen.queryByText("Could not send the invitation")).not.toBeInTheDocument();

    view.result.current.send.clearErrors();
    await waitFor(() => expect(view.result.current.send.fieldErrors).toEqual({}));
  });

  it("says the failure out loud when there is no field to land on", async () => {
    server.use(
      http.post("*/api/v1/workspaces/:workspaceId/invitations", () =>
        HttpResponse.json(
          {
            detail: "Members cannot be invited as the workspace owner",
            code: "CannotRemoveOwnerError",
          },
          { status: 409 },
        ),
      ),
    );

    const view = await withHooks();
    view.result.current.send.send({ email: "fine@hookforge.dev", role: "member" });

    await waitFor(() =>
      expect(screen.getByText("Could not send the invitation")).toBeInTheDocument(),
    );
  });
});

describe("useRevokeInvitation", () => {
  it("drops the row immediately and names it in pendingId", async () => {
    const view = await withHooks();

    // Held open, so the absence below can only be the optimistic write.
    server.use(
      http.delete(
        "*/api/v1/workspaces/:workspaceId/invitations/:invitationId",
        () => new Promise<never>(() => undefined),
      ),
    );

    view.result.current.revoke.revoke(INVITATION_IDS.pendingDana);

    await waitFor(() =>
      expect(
        view.result.current.list.invitations.some(
          (invitation) => invitation.id === INVITATION_IDS.pendingDana,
        ),
      ).toBe(false),
    );
    expect(view.result.current.revoke.pendingId).toBe(INVITATION_IDS.pendingDana);
  });

  it("confirms through the real handler and says so", async () => {
    const view = await withHooks();

    view.result.current.revoke.revoke(INVITATION_IDS.pendingDana);

    await waitFor(() => expect(view.result.current.revoke.isPending).toBe(false));
    await waitFor(() =>
      expect(
        view.result.current.list.invitations.some(
          (invitation) => invitation.id === INVITATION_IDS.pendingDana,
        ),
      ).toBe(false),
    );
    expect(screen.getByText("Invitation revoked")).toBeInTheDocument();
  });

  it("puts the row back when the revoke is refused", async () => {
    const view = await withHooks();
    const before = view.result.current.list.invitations.map((invitation) => invitation.id);

    server.use(
      http.delete("*/api/v1/workspaces/:workspaceId/invitations/:invitationId", () =>
        HttpResponse.json(
          {
            detail: "This action requires the 'admin' role or higher",
            code: "InsufficientRoleError",
          },
          { status: 403 },
        ),
      ),
    );

    view.result.current.revoke.revoke(INVITATION_IDS.pendingDana);

    await waitFor(() => expect(view.result.current.revoke.isPending).toBe(false));
    expect(view.result.current.list.invitations.map((invitation) => invitation.id)).toEqual(before);
    expect(screen.getByText("Could not revoke the invitation")).toBeInTheDocument();
  });

  it("does not roll back after the user switched workspaces mid-flight", async () => {
    const view = await withHooks();

    // The refusal is held until the test says so — the switch has to land
    // between the optimistic removal and the error.
    let refuse!: () => void;
    server.use(
      http.delete(
        "*/api/v1/workspaces/:workspaceId/invitations/:invitationId",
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

    view.result.current.revoke.revoke(INVITATION_IDS.pendingDana);
    await waitFor(() =>
      expect(
        view.result.current.list.invitations.some(
          (invitation) => invitation.id === INVITATION_IDS.pendingDana,
        ),
      ).toBe(false),
    );

    // The switch lands while the DELETE is in flight. The list key is
    // workspace-unscoped, so an unguarded rollback would restore the *old*
    // workspace's rows into what is now the new workspace's cache entry.
    setActiveWorkspace("7f4f8f6e-0000-4000-8000-000000000000");
    refuse();

    await waitFor(() => expect(view.result.current.revoke.isPending).toBe(false));
    expect(screen.queryByText("Could not revoke the invitation")).not.toBeInTheDocument();
    // The snapshot belongs to a workspace that is no longer active, so the
    // restore is a no-op and the old workspace does not raise a toast in the new one.
    expect(
      view.result.current.list.invitations.some(
        (invitation) => invitation.id === INVITATION_IDS.pendingDana,
      ),
    ).toBe(false);
  });
});
