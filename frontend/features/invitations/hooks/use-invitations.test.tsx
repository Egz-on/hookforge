import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { setAccessGrant } from "@/lib/api/access-token";
import { INVITATION_IDS } from "@/mocks/fixtures/invitations";
import { SEEDED_USER, createInvitedUser, issueTokenPair } from "@/mocks/fixtures/users";
import { Harness } from "@/tests/harness";

import { useInvitations } from "./use-invitations";

/**
 * The invitations read against the real handlers — a real minted bearer, for
 * the reason `use-members.test.tsx` records: these routes verify the token
 * and resolve the caller's membership.
 */

const WORKSPACE_ID = SEEDED_USER.workspaceId;

function authenticateAs(userId: string): void {
  const pair = issueTokenPair(userId);
  setAccessGrant({ token: pair.access_token, expiresAt: Date.now() + pair.expires_in * 1000 });
}

beforeEach(() => authenticateAs(SEEDED_USER.userId));

describe("useInvitations", () => {
  it("maps the rows to view-models — the expired one included, undisguised", async () => {
    const { result } = renderHook(() => useInvitations(WORKSPACE_ID), { wrapper: Harness });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const byId = new Map(
      result.current.invitations.map((invitation) => [invitation.id, invitation]),
    );
    const pending = byId.get(INVITATION_IDS.pendingDana);
    const expired = byId.get(INVITATION_IDS.expiredMiriam);

    expect(pending?.email).toBe("dana@hookforge.dev");
    expect(pending?.role).toBe("member");
    expect(pending?.expiresAt).toBeInstanceOf(Date);

    // There is no status column server-side: the expired row is still a row,
    // and "expired" is the table's derivation, not this hook's.
    expect(expired?.email).toBe("miriam@hookforge.dev");
    expect(expired?.expiresAt.getTime()).toBeLessThan(Date.now());

    expect(result.current.isForbidden).toBe(false);
  });

  it("does not run at all without a workspace", () => {
    const { result } = renderHook(() => useInvitations(null), { wrapper: Harness });

    expect(result.current.invitations).toEqual([]);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("reports a below-admin caller's 403 as isForbidden", async () => {
    const viewer = createInvitedUser(
      "viewer-invitations@hookforge.test",
      "signal-room-2026",
      WORKSPACE_ID,
      "viewer",
    );
    authenticateAs(viewer.userId);

    const { result } = renderHook(() => useInvitations(WORKSPACE_ID), { wrapper: Harness });

    await waitFor(() => expect(result.current.isForbidden).toBe(true));
    expect(result.current.invitations).toEqual([]);
  });
});
