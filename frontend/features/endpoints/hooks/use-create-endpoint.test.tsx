import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { endpointKeys } from "@/features/endpoints/keys";
import type { Endpoint } from "@/lib/domain/types";
import { server } from "@/mocks/node";
import { Harness, authenticateForTests, harnessClient } from "@/tests/harness";

import { useCreateEndpoint } from "./use-create-endpoint";
import { useEndpoints } from "./use-endpoints";

/**
 * The optimistic create, its rollback, and the one-time secret.
 *
 * Both hooks are mounted in the same tree so the assertions are about what a
 * *screen* observes — the list the user is looking at while the request is in
 * flight — rather than about a `setQueryData` call in isolation.
 */

const VALID = {
  url: "https://api.example.com/hooks",
  eventTypes: ["order.created"],
};

beforeEach(authenticateForTests);

function renderCreate() {
  const onCreated = vi.fn();

  const view = renderHook(
    () => ({ create: useCreateEndpoint({ onCreated }), list: useEndpoints() }),
    { wrapper: Harness },
  );

  return { ...view, onCreated };
}

/** The list has to be warm before the optimistic write has anything to write into. */
async function withLoadedList() {
  const view = renderCreate();
  await waitFor(() => expect(view.result.current.list.isLoading).toBe(false));
  return view;
}

describe("useCreateEndpoint", () => {
  it("shows the new row before the server has answered", async () => {
    const { result } = await withLoadedList();
    const before = result.current.list.endpoints.length;

    // The response is held open for the whole test, so the only thing that can
    // have produced the row below is the optimistic write.
    server.use(http.post("*/api/v1/endpoints", () => new Promise<never>(() => undefined)));

    result.current.create.create(VALID);

    await waitFor(() => expect(result.current.list.endpoints.length).toBe(before + 1));
    // Newest first, which is the order the list renders and the order the
    // server's own create returns.
    expect(result.current.list.endpoints[0]?.url).toBe(VALID.url);
  });

  it("rolls the row back and maps a 422 onto the field it is about", async () => {
    const { result } = await withLoadedList();
    const before = result.current.list.endpoints.map((endpoint) => endpoint.id);

    server.use(
      http.post("*/api/v1/endpoints", () =>
        HttpResponse.json(
          {
            detail:
              "body.url: Value error, URL resolves to a private, loopback or link-local address",
            code: "ValidationError",
          },
          { status: 422 },
        ),
      ),
    );

    result.current.create.create({ ...VALID, url: "http://localhost:3000/hook" });

    await waitFor(() => expect(result.current.create.fieldErrors.url).toBeDefined());
    expect(result.current.create.fieldErrors.url).toContain("private, loopback");
    // The snapshot is restored exactly — not merely "one shorter".
    expect(result.current.list.endpoints.map((endpoint) => endpoint.id)).toEqual(before);
  });

  it("maps a 422 about the subscriptions onto the subscriptions field", async () => {
    const { result } = await withLoadedList();

    server.use(
      http.post("*/api/v1/endpoints", () =>
        HttpResponse.json(
          {
            detail: "body.event_types: List should have at most 100 items",
            code: "ValidationError",
          },
          { status: 422 },
        ),
      ),
    );

    result.current.create.create(VALID);

    // `event_types` → `eventTypes`, which is what the form's field is called.
    await waitFor(() => expect(result.current.create.fieldErrors.eventTypes).toBeDefined());
  });

  it("hands the secret to the caller and writes it nowhere", async () => {
    const { result, onCreated } = await withLoadedList();

    result.current.create.create(VALID);

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));

    const created = onCreated.mock.calls[0]![0] as { secret: string; endpoint: Endpoint };
    expect(created.secret).toMatch(/^whsec_/);
    expect(created.endpoint.url).toBe(VALID.url);

    /**
     * The structural half of faza3.md § *Secret one-time reveal*: the cache is
     * inspectable in devtools and serialisable by any future persistence, so a
     * secret written into it would outlive the dialog that showed it. Asserted
     * over the *whole* cache rather than over the two keys we happen to write,
     * because the failure this guards against is a write nobody remembered.
     */
    const dumped = JSON.stringify(
      harnessClient()
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
    );
    expect(dumped).not.toContain(created.secret);
    expect(dumped).not.toContain("whsec_");
  });

  it("replaces the optimistic row with the server's, id and all", async () => {
    const { result, onCreated } = await withLoadedList();

    result.current.create.create(VALID);
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));

    const created = onCreated.mock.calls[0]![0] as { endpoint: Endpoint };

    await waitFor(() => {
      const rows = harnessClient().getQueryData<Endpoint[]>(endpointKeys.list()) ?? [];
      expect(rows.some((row) => row.id === created.endpoint.id)).toBe(true);
      // Exactly one row for this URL: a temp row left beside the real one is the
      // classic optimistic-create bug, and it only shows up as a duplicate.
      expect(rows.filter((row) => row.url === VALID.url)).toHaveLength(1);
    });
  });

  it("seeds the detail cache so opening the new endpoint does not flash a skeleton", async () => {
    const { result, onCreated } = await withLoadedList();

    result.current.create.create(VALID);
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));

    const created = onCreated.mock.calls[0]![0] as { endpoint: Endpoint };
    const detail = harnessClient().getQueryData<Endpoint>(endpointKeys.detail(created.endpoint.id));

    expect(detail?.url).toBe(VALID.url);
    expect(JSON.stringify(detail)).not.toContain("whsec_");
  });
});
