import { QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it } from "vitest";

import { createQueryClient } from "@/features/query/providers/query-provider";
import { resetAccessGrantForTests, setAccessGrant } from "@/lib/api/access-token";
import { resetActiveWorkspaceForTests, setActiveWorkspace } from "@/lib/api/active-workspace";
import { resetRefreshStateForTests } from "@/lib/api/auth-refresh";
import { SESSION_ROUTES } from "@/lib/api/client-config";
import { sessionLogin } from "@/lib/api/session-client";
import { SEEDED_USER, issueTokenPair } from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";

import { useMe } from "./use-me";

/**
 * The identity query, driven end to end: `apiRequest` → the BFF fake → the mock
 * backend's `/auth/me` → Zod → a view-model.
 *
 * Nothing is stubbed, and that is the point. The three properties this hook is
 * responsible for — the refresh handshake on a cold tab, the gate that keeps it
 * off `/login`, and the schema at the edge — are all properties of the layers
 * underneath it, so a test that mocked `apiRequest` would assert none of them.
 */

/**
 * A fresh client per mount, and `QueryClientProvider` rather than
 * `QueryProvider`: the latter deliberately memoises one client per *browser*, so
 * in a single test file every case after the first would read the previous
 * one's cached `/me` instead of the response its own handler returns. The
 * defaults under test — the retry policy, the stale time — still come from
 * `createQueryClient`.
 */
function mountMe(enabled = true) {
  const client = createQueryClient();

  return renderHook(() => useMe({ enabled }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

/** A token the mock backend will accept, in memory, exactly as a warm tab holds one. */
function seedAccessToken(userId = SEEDED_USER.userId): void {
  const pair = issueTokenPair(userId);
  setAccessGrant({ token: pair.access_token, expiresAt: Date.now() + pair.expires_in * 1000 });
}

beforeEach(() => {
  resetAccessGrantForTests();
  resetRefreshStateForTests();
  resetActiveWorkspaceForTests();
});

describe("useMe", () => {
  it("reports the identity and every membership", async () => {
    seedAccessToken();

    const { result } = mountMe();

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.email).toBe(SEEDED_USER.email);
    // Mapped to view-models — `{id, name, role}`, not the wire's `{workspace_id, name,
    // role, joined_at}` — because `components/**` may not learn a DTO shape.
    expect(result.current.workspaces).toEqual([
      { id: "c72b04f9-1d63-4e8a-b095-6f3d81a7c250", name: "Analytical Engine", role: "owner" },
      { id: "5a1f7d38-2c94-4b17-8e60-9d4a3b2c1e05", name: "Signal Room", role: "member" },
    ]);
  });

  it("keeps the backend's order, so the first entry is the default workspace", async () => {
    seedAccessToken();

    const { result } = mountMe();

    await waitFor(() => expect(result.current.workspaces).toHaveLength(2));
    // `AuthUseCases.me` sorts by `joined_at`; re-sorting here would make two
    // places responsible for what `Session.workspaceId` means by "default".
    expect(result.current.workspaces[0]?.name).toBe("Analytical Engine");
  });

  /**
   * The gate, stated as the request that must not happen. `apiRequest` refreshes
   * when memory holds no token, so an ungated query on `/login` would fire a
   * refresh at the BFF on every cold visit to the sign-in form.
   */
  it("sends nothing at all while it is disabled", async () => {
    let calls = 0;
    server.use(
      http.get(`*${SESSION_ROUTES.me}`, () => {
        calls += 1;
        return HttpResponse.json({});
      }),
    );

    const { result } = mountMe(false);

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(calls).toBe(0);
    expect(result.current.email).toBeNull();
    // Reported as settled rather than pending: a disabled query is permanently
    // pending, so a shell that keyed its loading state off `isPending` would spin
    // forever on the sign-in screen.
    expect(result.current.isLoading).toBe(false);
  });

  /**
   * The cold-tab path, and the whole reason this goes through `apiRequest`
   * rather than `apiFetch`. The access token died with the previous document;
   * only the refresh cookie survived. The first attempt has no bearer, so the
   * fetcher refreshes and retries — and the retry is what answers.
   */
  it("recovers a cold tab through the refresh handshake", async () => {
    // A real sign-in, so the BFF fake is holding a refresh cookie…
    await sessionLogin({ email: SEEDED_USER.email, password: SEEDED_USER.password });
    // …and then the document is thrown away, which is all a reload is.
    resetAccessGrantForTests();
    resetRefreshStateForTests();

    const { result } = mountMe();

    await waitFor(() => expect(result.current.email).toBe(SEEDED_USER.email));
  });

  it("is explicitly unscoped, whatever workspace is selected", async () => {
    seedAccessToken();
    setActiveWorkspace("ws_selected");

    let sentWorkspace: string | null = "not captured";
    server.use(
      http.get(`*${SESSION_ROUTES.me}`, ({ request }) => {
        sentWorkspace = request.headers.get("x-workspace-id");
        return HttpResponse.json({
          user_id: SEEDED_USER.userId,
          email: SEEDED_USER.email,
          is_active: true,
          created_at: SEEDED_USER.createdAt,
          last_login_at: null,
          workspaces: [],
        });
      }),
    );

    const { result } = mountMe();
    await waitFor(() => expect(result.current.email).toBe(SEEDED_USER.email));

    // `apiRequest` attaches the selected workspace by default. This is the one
    // call that opts out: `/me` is what a client reads *before* it can pick one,
    // so scoping it to a workspace would make the answer depend on the question.
    expect(sentWorkspace).toBeNull();
  });

  it("accepts a null last_login_at rather than calling it a contract failure", async () => {
    // Nullable in the contract, and reachable: an account can exist before it has
    // ever been signed into. Rejecting it would break the first login of a user
    // created by an invitation.
    seedAccessToken();
    server.use(
      http.get(`*${SESSION_ROUTES.me}`, () =>
        HttpResponse.json({
          user_id: SEEDED_USER.userId,
          email: SEEDED_USER.email,
          is_active: true,
          created_at: SEEDED_USER.createdAt,
          last_login_at: null,
          workspaces: [],
        }),
      ),
    );

    const { result } = mountMe();

    await waitFor(() => expect(result.current.email).toBe(SEEDED_USER.email));
    expect(result.current.error).toBeNull();
    // Empty is a real answer — a user's last membership can be removed without
    // deactivating them — and not an error either.
    expect(result.current.workspaces).toEqual([]);
  });

  it("refuses a response whose shape it cannot read", async () => {
    seedAccessToken();
    server.use(
      http.get(`*${SESSION_ROUTES.me}`, () =>
        HttpResponse.json({ user_id: SEEDED_USER.userId, workspaces: "all of them" }),
      ),
    );

    const { result } = mountMe();

    await waitFor(() => expect(result.current.error).not.toBeNull());
    // A contract failure, not a session failure: the request succeeded and the
    // shape did not match, so nothing here should look like a reason to sign out.
    expect(result.current.email).toBeNull();
  });
});
