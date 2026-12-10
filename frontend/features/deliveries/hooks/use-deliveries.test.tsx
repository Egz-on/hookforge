import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import type { DeliveryDto } from "@/lib/api/dto";
import { DELIVERIES_PAGE_SIZE, NO_DELIVERY_FILTERS } from "@/lib/domain/delivery-filters";
import { DELIVERY_IDS, deliveryFixtures } from "@/mocks/fixtures/deliveries";
import { ENDPOINT_IDS } from "@/mocks/fixtures/endpoints";
import { server } from "@/mocks/node";
import { Harness, authenticateForTests, harnessClient } from "@/tests/harness";

import { deliveryKeys } from "../keys";

import { useDeliveries } from "./use-deliveries";

/**
 * Offset pagination against a contract that offers no total and no cursor, and
 * the filters-in-the-key rule that keeps two views from sharing one cache entry.
 */

beforeEach(authenticateForTests);

function renderDeliveries(filters = NO_DELIVERY_FILTERS) {
  return renderHook(() => useDeliveries(filters), { wrapper: Harness });
}

/** A page of `count` synthetic rows, so the page-size boundary is reachable. */
function page(count: number, offset: number): DeliveryDto[] {
  return Array.from({ length: count }, (_, index) => ({
    ...deliveryFixtures[0]!,
    id: `00000000-0000-4000-8000-${String(offset + index).padStart(12, "0")}`,
  }));
}

describe("useDeliveries", () => {
  it("maps the wire rows into view-models with derived states", async () => {
    const { result } = renderDeliveries();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const states = new Map(result.current.deliveries.map((row) => [row.id, row.state]));
    expect(states.get(DELIVERY_IDS.landed)).toBe("success");
    expect(states.get(DELIVERY_IDS.deadLettered)).toBe("dead_letter");
    expect(states.get(DELIVERY_IDS.backingOff)).toBe("retrying");
  });

  it("reports no next page when the first one comes back short", async () => {
    const { result } = renderDeliveries();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // The fixtures are four rows against a limit of fifty.
    expect(result.current.hasNextPage).toBe(false);
  });

  /**
   * The documented edge: a final page holding *exactly* `limit` rows is
   * indistinguishable from a full one, so `hasNextPage` stays true and one extra
   * empty fetch happens. Cheaper than a count round-trip on every view.
   */
  it("reports a next page when one comes back exactly full", async () => {
    server.use(
      http.get("*/api/v1/deliveries", () => HttpResponse.json(page(DELIVERIES_PAGE_SIZE, 0))),
    );

    const { result } = renderDeliveries();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.deliveries).toHaveLength(DELIVERIES_PAGE_SIZE);
    expect(result.current.hasNextPage).toBe(true);
  });

  it("asks for the next offset from what it already holds, not from the page count", async () => {
    const offsets: string[] = [];

    server.use(
      http.get("*/api/v1/deliveries", ({ request }) => {
        const offset = new URL(request.url).searchParams.get("offset") ?? "0";
        offsets.push(offset);
        // A short first page followed by a request for more would skip rows if
        // the offset were `pages.length * limit`.
        return HttpResponse.json(offset === "0" ? page(DELIVERIES_PAGE_SIZE, 0) : page(3, 50));
      }),
    );

    const { result } = renderDeliveries();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    result.current.fetchNextPage();

    await waitFor(() => expect(result.current.deliveries).toHaveLength(DELIVERIES_PAGE_SIZE + 3));
    expect(offsets).toEqual(["0", String(DELIVERIES_PAGE_SIZE)]);
    expect(result.current.hasNextPage).toBe(false);
  });

  it("puts every filter on the wire under the contract's own parameter names", async () => {
    let query: URLSearchParams | null = null;
    server.use(
      http.get("*/api/v1/deliveries", ({ request }) => {
        query = new URL(request.url).searchParams;
        return HttpResponse.json([]);
      }),
    );

    const { result } = renderDeliveries({
      status: "dead_letter",
      endpointId: ENDPOINT_IDS.orders,
      since: "2026-07-01",
      until: "2026-07-21",
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(query!.get("status")).toBe("dead_letter");
    expect(query!.get("endpoint_id")).toBe(ENDPOINT_IDS.orders);
    // Bare dates are widened to instants — `until` to the start of the *next*
    // day, because the backend's upper bound is exclusive.
    expect(new Date(query!.get("until")!).getDate()).toBe(22);
    expect(query!.get("limit")).toBe(String(DELIVERIES_PAGE_SIZE));
  });

  it("omits an unset filter rather than sending the string 'null'", async () => {
    let query: URLSearchParams | null = null;
    server.use(
      http.get("*/api/v1/deliveries", ({ request }) => {
        query = new URL(request.url).searchParams;
        return HttpResponse.json([]);
      }),
    );

    const { result } = renderDeliveries();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(query!.has("status")).toBe(false);
    expect(query!.has("endpoint_id")).toBe(false);
  });

  /**
   * A filter change must be a *new* query with its own entry, not a mutation of
   * the previous result — otherwise going back to an earlier filter refetches
   * instead of hitting a warm cache, and two overlapping changes can race so the
   * slower response lands under the faster one's label.
   */
  it("gives each filter set its own cache entry", async () => {
    const first = renderDeliveries();
    await waitFor(() => expect(first.result.current.isLoading).toBe(false));

    const second = renderDeliveries({ ...NO_DELIVERY_FILTERS, status: "success" });
    await waitFor(() => expect(second.result.current.isLoading).toBe(false));

    const keys = harnessClient()
      .getQueryCache()
      .getAll()
      .filter((query) => query.queryKey[1] === "list" && query.queryKey[0] === deliveryKeys.all[0]);

    expect(keys).toHaveLength(2);
  });

  it("hashes two identically-shaped filter objects to one entry", async () => {
    const a = renderDeliveries({ status: "success", endpointId: null, since: null, until: null });
    await waitFor(() => expect(a.result.current.isLoading).toBe(false));

    // Same values, different key order — TanStack hashes structurally, and the
    // `null`-rather-than-optional shape is what keeps that true.
    const b = renderDeliveries({ until: null, since: null, endpointId: null, status: "success" });
    await waitFor(() => expect(b.result.current.isLoading).toBe(false));

    const lists = harnessClient()
      .getQueryCache()
      .getAll()
      .filter((query) => query.queryKey[1] === "list" && query.queryKey[0] === deliveryKeys.all[0]);

    expect(lists).toHaveLength(1);
  });
});
