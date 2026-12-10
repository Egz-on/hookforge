import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setAccessGrant } from "@/lib/api/access-token";
import { resetActiveWorkspaceForTests, setActiveWorkspace } from "@/lib/api/active-workspace";
import { API_KEY_IDS } from "@/mocks/fixtures/api-keys";
import { SEEDED_USER, issueTokenPair } from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";
import { Harness } from "@/tests/harness";

import { useApiKeys } from "./use-api-keys";

/**
 * The list read against the real handlers.
 *
 * A *minted* token rather than the harness's opaque `authenticateForTests`
 * string, because the api-keys handlers are the first in the app that verify
 * the bearer and resolve the caller's workspace — the Phase 3 handlers never
 * looked. The `X-Workspace-Id` store is set too: the seeded user belongs to
 * two workspaces, and the mock answers a headerless multi-membership call
 * with the backend's 400.
 */
function authenticateAsSeededOwner(): void {
  const pair = issueTokenPair(SEEDED_USER.userId);
  setAccessGrant({ token: pair.access_token, expiresAt: Date.now() + pair.expires_in * 1000 });
  setActiveWorkspace(SEEDED_USER.workspaceId);
}

beforeEach(authenticateAsSeededOwner);
// The harness resets the token; the workspace store is this file's to clean.
afterEach(resetActiveWorkspaceForTests);

function renderList() {
  return renderHook(() => useApiKeys(SEEDED_USER.workspaceId), { wrapper: Harness });
}

describe("useApiKeys", () => {
  it("maps the wire rows to view-models, soft-revoked row included", async () => {
    const { result } = renderList();

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const byId = new Map(result.current.apiKeys.map((key) => [key.id, key]));
    const ci = byId.get(API_KEY_IDS.ci);
    const retired = byId.get(API_KEY_IDS.retired);

    expect(ci?.name).toBe("CI deploy hook");
    expect(ci?.isActive).toBe(true);
    expect(ci?.createdAt).toBeInstanceOf(Date);
    expect(ci?.expiresAt).toBeNull();

    // The revoked key is still a row — revocation is soft, and the list is
    // the record of what existed.
    expect(retired?.isActive).toBe(false);
    expect(retired?.expiresAt).toBeInstanceOf(Date);

    expect(result.current.isForbidden).toBe(false);
  });

  it("reports a refusal as denied, not broken", async () => {
    server.use(
      http.get("*/api/v1/api-keys", () =>
        HttpResponse.json(
          {
            detail: "This action requires the 'admin' role or higher",
            code: "InsufficientRoleError",
          },
          { status: 403 },
        ),
      ),
    );

    const { result } = renderList();

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.isForbidden).toBe(true);
    expect(result.current.apiKeys).toHaveLength(0);
  });

  it("keeps isForbidden false for an ordinary failure — the retry state owns those", async () => {
    server.use(
      http.get("*/api/v1/api-keys", () =>
        HttpResponse.json(
          { detail: "Internal server error", code: "internal_error" },
          { status: 500 },
        ),
      ),
    );

    const { result } = renderList();

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.isForbidden).toBe(false);
  });
});
