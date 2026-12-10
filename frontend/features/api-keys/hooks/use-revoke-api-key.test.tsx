import { renderHook, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAccessGrant } from "@/lib/api/access-token";
import { resetActiveWorkspaceForTests, setActiveWorkspace } from "@/lib/api/active-workspace";
import { API_KEY_IDS } from "@/mocks/fixtures/api-keys";
import { SEEDED_USER, issueTokenPair } from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";
import { Harness } from "@/tests/harness";

import { useApiKeys } from "./use-api-keys";
import { useRevokeApiKey } from "./use-revoke-api-key";

/**
 * The optimistic revoke — a *flip*, never a removal — and its rollback.
 *
 * Both hooks are mounted in one tree so the assertions are about what the
 * screen observes: the row the user is looking at while the DELETE is in
 * flight, and the row they get back when the server refuses.
 */

/** Minted, not the opaque test string — these handlers verify the bearer. */
function authenticateAsSeededOwner(): void {
  const pair = issueTokenPair(SEEDED_USER.userId);
  setAccessGrant({ token: pair.access_token, expiresAt: Date.now() + pair.expires_in * 1000 });
  setActiveWorkspace(SEEDED_USER.workspaceId);
}

beforeEach(authenticateAsSeededOwner);
afterEach(resetActiveWorkspaceForTests);

function renderRevoke() {
  const onRevoked = vi.fn();

  const view = renderHook(
    () => ({ revoke: useRevokeApiKey({ onRevoked }), list: useApiKeys(SEEDED_USER.workspaceId) }),
    {
      wrapper: Harness,
    },
  );

  return { ...view, onRevoked };
}

async function withLoadedList() {
  const view = renderRevoke();
  await waitFor(() => expect(view.result.current.list.isLoading).toBe(false));
  return view;
}

function rowById(view: Awaited<ReturnType<typeof withLoadedList>>, id: string) {
  return view.result.current.list.apiKeys.find((key) => key.id === id);
}

describe("useRevokeApiKey", () => {
  it("flips the row to revoked before the server answers — and keeps the row", async () => {
    const view = await withLoadedList();
    const before = view.result.current.list.apiKeys.length;

    // The response is held open for the whole test, so the only thing that
    // can have produced the flip below is the optimistic write.
    server.use(
      http.delete("*/api/v1/api-keys/:apiKeyId", () => new Promise<never>(() => undefined)),
    );

    view.result.current.revoke.revoke(API_KEY_IDS.ci);

    await waitFor(() => expect(rowById(view, API_KEY_IDS.ci)?.isActive).toBe(false));
    // Soft revoke: the row *stays*. Filtering it out would show a delete the
    // server never performed.
    expect(view.result.current.list.apiKeys.length).toBe(before);
    expect(view.result.current.revoke.pendingId).toBe(API_KEY_IDS.ci);
  });

  it("rolls the flip back when the server refuses with a 403", async () => {
    const view = await withLoadedList();
    expect(rowById(view, API_KEY_IDS.ci)?.isActive).toBe(true);

    server.use(
      http.delete("*/api/v1/api-keys/:apiKeyId", () =>
        HttpResponse.json(
          {
            detail: "This action requires the 'admin' role or higher",
            code: "InsufficientRoleError",
          },
          { status: 403 },
        ),
      ),
    );

    view.result.current.revoke.revoke(API_KEY_IDS.ci);

    // Rolled back to active — the refusal left the world as it found it —
    // and the failure is said out loud, because a row quietly reverting is
    // indistinguishable from a bug.
    await waitFor(() =>
      expect(screen.getByText("Could not revoke the API key")).toBeInTheDocument(),
    );
    expect(rowById(view, API_KEY_IDS.ci)?.isActive).toBe(true);
    expect(view.onRevoked).not.toHaveBeenCalled();
  });

  it("does not roll back after the user switched workspaces mid-flight", async () => {
    const view = await withLoadedList();

    // The refusal is held until the test says so — the switch has to land
    // between the optimistic flip and the error.
    let refuse!: () => void;
    server.use(
      http.delete(
        "*/api/v1/api-keys/:apiKeyId",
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

    view.result.current.revoke.revoke(API_KEY_IDS.ci);
    await waitFor(() => expect(rowById(view, API_KEY_IDS.ci)?.isActive).toBe(false));

    // The switch lands while the DELETE is in flight. The list key is
    // workspace-unscoped, so an unguarded rollback would restore the *old*
    // workspace's rows into what is now the new workspace's cache entry.
    setActiveWorkspace("7f4f8f6e-0000-4000-8000-000000000000");
    refuse();

    await waitFor(() => expect(view.result.current.revoke.isPending).toBe(false));
    expect(screen.queryByText("Could not revoke the API key")).not.toBeInTheDocument();
    // The snapshot belongs to a workspace that is no longer active, so the
    // restore is a no-op and the old workspace does not raise a toast in the new one.
    expect(rowById(view, API_KEY_IDS.ci)?.isActive).toBe(false);
  });

  it("confirms against the store: the flip survives the invalidation refetch", async () => {
    const view = await withLoadedList();

    view.result.current.revoke.revoke(API_KEY_IDS.ci);

    await waitFor(() => expect(view.onRevoked).toHaveBeenCalledTimes(1));
    expect(screen.getByText("API key revoked")).toBeInTheDocument();

    // The refetch the success invalidation triggers re-reads the store, where
    // the mock has now really flipped the row — the optimistic state and the
    // server state agree.
    await waitFor(() => expect(rowById(view, API_KEY_IDS.ci)?.isActive).toBe(false));
    expect(view.result.current.revoke.pendingId).toBeNull();
  });
});
