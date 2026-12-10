import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import { setAccessGrant } from "@/lib/api/access-token";
import { SEEDED_USER, createInvitedUser, issueTokenPair } from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";
import { Harness } from "@/tests/harness";

import { useMembers } from "./use-members";

/**
 * The roster read against the real handlers — which, unlike every Phase 3
 * handler, verify the bearer and resolve the caller's membership. The
 * harness's opaque `authenticateForTests` string would bounce off
 * `readTokenClaims` with a 401, so these tests mint a *real* pair from the
 * fixture store, the same way the api-keys hook tests do.
 */

const WORKSPACE_ID = SEEDED_USER.workspaceId;

function authenticateAs(userId: string): void {
  const pair = issueTokenPair(userId);
  setAccessGrant({ token: pair.access_token, expiresAt: Date.now() + pair.expires_in * 1000 });
}

beforeEach(() => authenticateAs(SEEDED_USER.userId));

describe("useMembers", () => {
  it("maps the roster to view-models — the seeded owner is a row of it", async () => {
    const { result } = renderHook(() => useMembers(WORKSPACE_ID), { wrapper: Harness });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const owner = result.current.members.find((member) => member.userId === SEEDED_USER.userId);
    expect(owner?.role).toBe("owner");
    expect(owner?.workspaceId).toBe(WORKSPACE_ID);
    expect(owner?.joinedAt).toBeInstanceOf(Date);
    expect(result.current.isForbidden).toBe(false);
  });

  it("does not run at all without a workspace — null is 'nothing to ask about'", () => {
    const { result } = renderHook(() => useMembers(null), { wrapper: Harness });

    expect(result.current.members).toEqual([]);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("reports the 403 a demoted caller meets as isForbidden — a state, not a failure", async () => {
    const viewer = createInvitedUser(
      "viewer@hookforge.test",
      "signal-room-2026",
      WORKSPACE_ID,
      "viewer",
    );
    authenticateAs(viewer.userId);

    const { result } = renderHook(() => useMembers(WORKSPACE_ID), { wrapper: Harness });

    await waitFor(() => expect(result.current.isForbidden).toBe(true));
    expect(result.current.members).toEqual([]);
  });

  it("keeps a plain failure out of isForbidden", async () => {
    server.use(
      http.get("*/api/v1/workspaces/:workspaceId/members", () =>
        HttpResponse.json(
          { detail: "Internal server error", code: "internal_error" },
          { status: 500 },
        ),
      ),
    );

    const { result } = renderHook(() => useMembers(WORKSPACE_ID), { wrapper: Harness });

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.isForbidden).toBe(false);
  });
});
