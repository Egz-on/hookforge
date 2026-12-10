import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { INVITATION_IDS, invitationTokenFor } from "@/mocks/fixtures/invitations";
import { SEEDED_USER } from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";
import { Harness, authenticateForTests, harnessClient } from "@/tests/harness";

import { useAcceptInvitation } from "./use-accept-invitation";

/**
 * The accept mutation against the full mock state machine: the same token
 * answers 200 and then behaves idempotently, an expired row answers 410, a
 * missing one 404 — and every failure arrives at the caller as a `failure`
 * view-model rather than an error object, because the invite screen has no
 * toast provider to fall back on.
 *
 * `authenticateForTests` runs even though the route is public, and that is the
 * point of one assertion below: a token sitting in memory must NOT leak onto
 * the wire, because `acceptInvitation` opts out of authentication entirely.
 */

beforeEach(authenticateForTests);

const PENDING_TOKEN = invitationTokenFor(INVITATION_IDS.pendingDana);
const EXPIRED_TOKEN = invitationTokenFor(INVITATION_IDS.expiredMiriam);

/** Comfortably past the backend's eight-character minimum. */
const PASSWORD = "signal-room-2026";

function renderAccept() {
  const onAccepted = vi.fn();
  const view = renderHook(() => useAcceptInvitation({ onAccepted }), { wrapper: Harness });
  return { ...view, onAccepted };
}

describe("useAcceptInvitation", () => {
  it("accepts a pending invitation and maps the DTO to the view-model", async () => {
    const { result, onAccepted } = renderAccept();

    result.current.accept({ token: PENDING_TOKEN, password: PASSWORD });

    await waitFor(() => expect(onAccepted).toHaveBeenCalledTimes(1));

    // The fixture invite is for `member` in the seeded owner workspace; the
    // mapped result speaks camelCase and the narrowed role union.
    expect(onAccepted).toHaveBeenCalledWith({
      workspaceId: SEEDED_USER.workspaceId,
      userId: expect.any(String),
      role: "member",
    });
    expect(result.current.failure).toBeNull();
  });

  it("reads a token nothing resolves as invalid — revoked and never-existed alike", async () => {
    const { result, onAccepted } = renderAccept();

    result.current.accept({ token: "inv-tok-never-existed", password: PASSWORD });

    await waitFor(() => expect(result.current.failure).not.toBeNull());
    expect(result.current.failure?.kind).toBe("invalid");
    expect(result.current.failure?.fieldError).toBeUndefined();
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("tells expired apart from invalid by the exception-class code, not the status kind", async () => {
    const { result } = renderAccept();

    result.current.accept({ token: EXPIRED_TOKEN, password: PASSWORD });

    // Both 404 and 410 normalize to `not_found`; only the code carries the
    // difference, and the two card states hang off exactly this branch.
    await waitFor(() => expect(result.current.failure?.kind).toBe("expired"));
  });

  it("turns the missing-password 422 into a field error carrying the backend's own sentence", async () => {
    const { result, onAccepted } = renderAccept();

    result.current.accept({ token: PENDING_TOKEN, password: null });

    await waitFor(() => expect(result.current.failure?.kind).toBe("passwordRequired"));
    expect(result.current.failure?.fieldError).toBe(
      "A password is required to create your account",
    );
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("surfaces a 429 as rate-limited with the Retry-After turned into advice", async () => {
    server.use(
      http.post("*/api/v1/invitations/accept", () =>
        HttpResponse.json(
          { detail: "Too many requests", code: "http_429" },
          { status: 429, headers: { "retry-after": "30" } },
        ),
      ),
    );

    const { result } = renderAccept();
    result.current.accept({ token: PENDING_TOKEN, password: PASSWORD });

    await waitFor(() => expect(result.current.failure?.kind).toBe("rateLimited"));
    expect(result.current.failure?.message).toContain("30 seconds");
  });

  it("folds anything else into `other` with a renderable sentence", async () => {
    server.use(
      http.post("*/api/v1/invitations/accept", () =>
        HttpResponse.json(
          { detail: "Internal server error", code: "internal_error" },
          { status: 500 },
        ),
      ),
    );

    const { result } = renderAccept();
    result.current.accept({ token: PENDING_TOKEN, password: PASSWORD });

    await waitFor(() => expect(result.current.failure?.kind).toBe("other"));
    expect(result.current.failure?.message.length).toBeGreaterThan(0);
  });

  it("clears the failure when the next attempt succeeds", async () => {
    const { result, onAccepted } = renderAccept();

    result.current.accept({ token: PENDING_TOKEN, password: null });
    await waitFor(() => expect(result.current.failure?.kind).toBe("passwordRequired"));

    result.current.accept({ token: PENDING_TOKEN, password: PASSWORD });

    await waitFor(() => expect(onAccepted).toHaveBeenCalledTimes(1));
    expect(result.current.failure).toBeNull();
  });

  it("sends no Authorization and no X-Workspace-Id on the public route", async () => {
    // `authenticateForTests` put a live token in memory before this test — the
    // strongest version of the claim: even with credentials at hand, the
    // fetcher must keep them off a public request whose body is the credential.
    let authorization: string | null = "unset";
    let workspaceHeader: string | null = "unset";

    server.use(
      http.post("*/api/v1/invitations/accept", ({ request }) => {
        authorization = request.headers.get("authorization");
        workspaceHeader = request.headers.get("x-workspace-id");
        return HttpResponse.json({
          workspace_id: SEEDED_USER.workspaceId,
          user_id: SEEDED_USER.userId,
          role: "member",
        });
      }),
    );

    const { result, onAccepted } = renderAccept();
    result.current.accept({ token: PENDING_TOKEN, password: PASSWORD });

    await waitFor(() => expect(onAccepted).toHaveBeenCalled());
    expect(authorization).toBeNull();
    expect(workspaceHeader).toBeNull();
  });

  it("keeps the token out of every query key and cache entry", async () => {
    const { result, onAccepted } = renderAccept();

    result.current.accept({ token: PENDING_TOKEN, password: PASSWORD });
    await waitFor(() => expect(onAccepted).toHaveBeenCalledTimes(1));

    // The whole query cache, keys and data alike, serialised and searched. A
    // keyed mutation or a `setQueryData` of the response would fail this — the
    // token's only legal homes are the request body and the caller's closure.
    const dumped = JSON.stringify(
      harnessClient()
        .getQueryCache()
        .getAll()
        .map((query) => ({ key: query.queryKey, data: query.state.data })),
    );
    expect(dumped).not.toContain(PENDING_TOKEN);
  });
});
