import { renderHook, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAccessGrant } from "@/lib/api/access-token";
import { resetActiveWorkspaceForTests, setActiveWorkspace } from "@/lib/api/active-workspace";
import type { ApiKeySecret } from "@/lib/domain/types";
import { SEEDED_USER, issueTokenPair } from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";
import { Harness, harnessClient } from "@/tests/harness";

import { useApiKeys } from "./use-api-keys";
import { useCreateApiKey } from "./use-create-api-key";

/**
 * The create, and the one-time key.
 *
 * Both hooks are mounted in the same tree so the assertions are about what a
 * *screen* observes — the list the user is looking at — rather than about a
 * `setQueryData` call in isolation.
 */

const VALID = { name: "Deploy pipeline", expiresAt: null };

/** Minted, not the opaque test string — these handlers verify the bearer. */
function authenticateAsSeededOwner(): void {
  const pair = issueTokenPair(SEEDED_USER.userId);
  setAccessGrant({ token: pair.access_token, expiresAt: Date.now() + pair.expires_in * 1000 });
  setActiveWorkspace(SEEDED_USER.workspaceId);
}

beforeEach(authenticateAsSeededOwner);
afterEach(resetActiveWorkspaceForTests);

function renderCreate() {
  const onCreated = vi.fn();

  const view = renderHook(
    () => ({ create: useCreateApiKey({ onCreated }), list: useApiKeys(SEEDED_USER.workspaceId) }),
    {
      wrapper: Harness,
    },
  );

  return { ...view, onCreated };
}

async function withLoadedList() {
  const view = renderCreate();
  await waitFor(() => expect(view.result.current.list.isLoading).toBe(false));
  return view;
}

describe("useCreateApiKey", () => {
  it("hands the key to the caller and writes it nowhere", async () => {
    const { result, onCreated } = await withLoadedList();

    result.current.create.create(VALID);

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));

    const secret = onCreated.mock.calls[0]![0] as ApiKeySecret;
    expect(secret.rawKey).toMatch(/^hf_live_/);
    expect(secret.name).toBe(VALID.name);

    /**
     * The structural half of the one-time reveal: the cache is inspectable in
     * devtools and serialisable by any future persistence, so a key written
     * into it would outlive the dialog that showed it. Asserted over the
     * *whole* cache rather than over the keys we happen to write, because the
     * failure this guards against is a write nobody remembered.
     */
    const dumped = JSON.stringify(
      harnessClient()
        .getQueryCache()
        .getAll()
        .map((query) => query.state.data),
    );
    expect(dumped).not.toContain(secret.rawKey);
    expect(dumped).not.toContain("hf_key_");
  });

  it("invalidates the list so the row arrives from the server, key-free", async () => {
    const { result, onCreated } = await withLoadedList();
    const before = result.current.list.apiKeys.length;

    result.current.create.create(VALID);
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));

    // Not optimistic — the row appears only once the invalidated list refetch
    // lands, newest first, and it is the *list's* shape: no raw key on it.
    await waitFor(() => expect(result.current.list.apiKeys.length).toBe(before + 1));
    const row = result.current.list.apiKeys[0];
    expect(row?.name).toBe(VALID.name);
    expect(row?.isActive).toBe(true);
    expect(JSON.stringify(row)).not.toContain("hf_key_");
  });

  it("sends a chosen expiry and omits the field entirely for never-expires", async () => {
    const sent: unknown[] = [];
    server.use(
      http.post("*/api/v1/api-keys", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(
          {
            id: "9e0c0000-0000-4000-8000-000000000abc",
            name: "x",
            raw_key: "hf_key_override00000000000000000000",
            created_at: new Date().toISOString(),
          },
          { status: 201 },
        );
      }),
    );

    const { result, onCreated } = await withLoadedList();

    const expiresAt = new Date("2026-09-01T00:00:00").toISOString();
    result.current.create.create({ name: "Expiring", expiresAt });
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));

    result.current.create.create(VALID);
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(2));

    expect(sent[0]).toEqual({ name: "Expiring", expires_at: expiresAt });
    // Absent, not null: omitting is the spelling that cannot be misread.
    expect(sent[1]).toEqual({ name: VALID.name });
  });

  it("maps a 422 about the name onto the name field and raises no toast", async () => {
    server.use(
      http.post("*/api/v1/api-keys", () =>
        HttpResponse.json(
          {
            detail: "body.name: String should have at most 255 characters",
            code: "ValidationError",
          },
          { status: 422 },
        ),
      ),
    );

    const { result, onCreated } = await withLoadedList();

    result.current.create.create(VALID);

    await waitFor(() => expect(result.current.create.fieldErrors.name).toBeDefined());
    expect(result.current.create.fieldErrors.name).toContain("at most 255");
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("leaves the fields alone when the refusal has no field — a 403 is not a typo", async () => {
    server.use(
      http.post("*/api/v1/api-keys", () =>
        HttpResponse.json(
          {
            detail: "This action requires the 'admin' role or higher",
            code: "InsufficientRoleError",
          },
          { status: 403 },
        ),
      ),
    );

    const { result, onCreated } = await withLoadedList();

    result.current.create.create(VALID);

    // The refusal is said out loud instead: no field could carry it.
    await waitFor(() =>
      expect(screen.getByText("Could not create the API key")).toBeInTheDocument(),
    );
    expect(result.current.create.fieldErrors).toEqual({});
    expect(onCreated).not.toHaveBeenCalled();
  });
});
