import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import { endpointKeys } from "@/features/endpoints/keys";
import type { Endpoint } from "@/lib/domain/types";
import { ENDPOINT_IDS } from "@/mocks/fixtures/endpoints";
import { server } from "@/mocks/node";
import { Harness, authenticateForTests, harnessClient } from "@/tests/harness";

import { useDeleteEndpoint } from "./use-delete-endpoint";
import { useEndpoints } from "./use-endpoints";
import { useUpdateEndpoint } from "./use-update-endpoint";

/**
 * Update and delete — the two optimistic mutations whose failure path is the
 * point.
 *
 * Endpoints are safe to be optimistic about because they are user-owned and
 * low-contention; the price is that a refusal has to put the row back exactly as
 * it was, and "exactly" is what these assert.
 */

const ID = ENDPOINT_IDS.orders;

beforeEach(authenticateForTests);

function rowsInCache(): Endpoint[] {
  return harnessClient().getQueryData<Endpoint[]>(endpointKeys.list()) ?? [];
}

async function withUpdate() {
  const view = renderHook(() => ({ update: useUpdateEndpoint(ID), list: useEndpoints() }), {
    wrapper: Harness,
  });
  await waitFor(() => expect(view.result.current.list.isLoading).toBe(false));
  return view;
}

async function withDelete() {
  const view = renderHook(() => ({ remove: useDeleteEndpoint(ID), list: useEndpoints() }), {
    wrapper: Harness,
  });
  await waitFor(() => expect(view.result.current.list.isLoading).toBe(false));
  return view;
}

describe("useUpdateEndpoint", () => {
  it("patches the row in place, keeping its position", async () => {
    const { result } = await withUpdate();
    const positionBefore = result.current.list.endpoints.findIndex((row) => row.id === ID);

    result.current.update.update({ url: "https://api.acme.example/hooks/orders-v2" });

    await waitFor(() =>
      expect(result.current.list.endpoints.find((row) => row.id === ID)?.url).toBe(
        "https://api.acme.example/hooks/orders-v2",
      ),
    );
    // A patch that reordered the list would make the row the user clicked jump
    // away under their cursor.
    expect(result.current.list.endpoints.findIndex((row) => row.id === ID)).toBe(positionBefore);
  });

  it("sends only the keys the caller set", async () => {
    let sent: unknown = null;
    server.use(
      http.patch("*/api/v1/endpoints/:id", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({
          id: ID,
          url: "https://api.acme.example/hooks/orders",
          event_types: ["order.created"],
          is_active: false,
          failure_count: 0,
          created_at: "2026-05-02T11:20:04.000Z",
        });
      }),
    );

    const { result } = await withUpdate();
    result.current.update.update({ isActive: false });

    await waitFor(() => expect(sent).not.toBeNull());
    // Not `{url: null, event_types: null, is_active: false}` — "leave it alone"
    // is spelled as an absent key, which is the one spelling a future contract
    // revision cannot reinterpret as "clear it".
    expect(sent).toEqual({ is_active: false });
  });

  it("restores the previous row when the server refuses", async () => {
    const { result } = await withUpdate();
    const before = result.current.list.endpoints.find((row) => row.id === ID)!;

    server.use(
      http.patch("*/api/v1/endpoints/:id", () =>
        HttpResponse.json(
          { detail: "body.url: Value error, URL is not reachable", code: "ValidationError" },
          { status: 422 },
        ),
      ),
    );

    result.current.update.update({ url: "http://10.0.0.5/hook" });

    await waitFor(() => expect(result.current.update.fieldErrors.url).toBeDefined());
    expect(result.current.list.endpoints.find((row) => row.id === ID)).toEqual(before);
  });

  it("rolls the detail entry back too, not only the list", async () => {
    const { result } = await withUpdate();
    const before = result.current.list.endpoints.find((row) => row.id === ID)!;
    harnessClient().setQueryData(endpointKeys.detail(ID), before);

    server.use(
      http.patch("*/api/v1/endpoints/:id", () =>
        HttpResponse.json({ detail: "nope", code: "ValidationError" }, { status: 422 }),
      ),
    );

    result.current.update.update({ url: "https://elsewhere.example/hook" });

    await waitFor(() => expect(result.current.update.isPending).toBe(false));
    expect(harnessClient().getQueryData<Endpoint>(endpointKeys.detail(ID))).toEqual(before);
  });
});

describe("useDeleteEndpoint", () => {
  it("removes the row immediately and drops its detail entry on success", async () => {
    const { result } = await withDelete();
    harnessClient().setQueryData(endpointKeys.detail(ID), { id: ID });

    result.current.remove.remove();

    await waitFor(() =>
      expect(result.current.list.endpoints.some((row) => row.id === ID)).toBe(false),
    );

    // Removed rather than invalidated: an invalidation would send a GET for a
    // resource we have just been told is gone, and the 404 would surface as an
    // error toast for a delete that worked.
    await waitFor(() =>
      expect(harnessClient().getQueryData(endpointKeys.detail(ID))).toBeUndefined(),
    );
  });

  it("puts the row back when the delete is refused", async () => {
    const { result } = await withDelete();
    const before = rowsInCache().map((row) => row.id);

    server.use(
      http.delete("*/api/v1/endpoints/:id", () =>
        HttpResponse.json({ detail: "Endpoint not found.", code: "not_found" }, { status: 404 }),
      ),
    );

    result.current.remove.remove();

    await waitFor(() => expect(result.current.remove.isPending).toBe(false));
    expect(rowsInCache().map((row) => row.id)).toEqual(before);
  });
});
