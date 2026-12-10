import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import type { DeliveryDto } from "@/lib/api/dto";
import type { TimeRange } from "@/lib/domain/time-range";
import { deliveryFixtures } from "@/mocks/fixtures/deliveries";
import { server } from "@/mocks/node";
import { Harness, authenticateForTests } from "@/tests/harness";

import { useDeliverySeries } from "./use-delivery-series";

/**
 * The derived series against its two honesty rules: the window travels to the
 * wire as concrete instants, and the page cap is both honoured and *reported*
 * — a full final page flips `sampled` because a further page may exist.
 */

beforeEach(authenticateForTests);

/** The fixture rows' own morning, as a range the seeded store answers for. */
const FIXTURE_WINDOW: TimeRange = {
  preset: "custom",
  since: "2026-07-21T08:00:00.000Z",
  until: "2026-07-21T10:00:00.000Z",
};

function renderSeries(range: TimeRange = FIXTURE_WINDOW) {
  return renderHook(() => useDeliverySeries(range), { wrapper: Harness });
}

/** A page of `count` synthetic completed rows, so the cap boundary is reachable. */
function page(count: number, offset: number): DeliveryDto[] {
  return Array.from({ length: count }, (_, index) => ({
    ...deliveryFixtures[0]!,
    id: `00000000-0000-4000-8000-${String(offset + index).padStart(12, "0")}`,
  }));
}

describe("useDeliverySeries", () => {
  it("buckets the fixture rows by their completion instant", async () => {
    const { result } = renderSeries();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const buckets = result.current.buckets;
    // A two-hour span cuts five-minute buckets — a complete lattice of 24.
    expect(buckets).toHaveLength(24);

    // Only *outcomes* plot: the dead-letter completed 08:52:11 and the success
    // 09:14:22; the pending and retrying fixtures have no completion instant.
    expect(buckets[10]?.deadLetter).toBe(1);
    expect(buckets[14]?.success).toBe(1);
    expect(buckets.reduce((total, bucket) => total + bucket.total, 0)).toBe(2);

    // Four rows against a 200-row page: nothing was left behind.
    expect(result.current.sampled).toBe(false);
  });

  it("puts the resolved window on the wire as ISO instants", async () => {
    let query: URLSearchParams | null = null;
    server.use(
      http.get("*/api/v1/deliveries", ({ request }) => {
        query = new URL(request.url).searchParams;
        return HttpResponse.json([]);
      }),
    );

    // Bare dates, as the custom picker produces them — the hook must widen
    // them to instants (`until` exclusive, so the 21st is included).
    const { result } = renderSeries({ preset: "custom", since: "2026-07-01", until: "2026-07-21" });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(query!.get("since")).toBe(new Date(2026, 6, 1).toISOString());
    expect(query!.get("until")).toBe(new Date(2026, 6, 22).toISOString());
    expect(query!.get("limit")).toBe("200");
  });

  it("pages past a full page and stops at the first short one", async () => {
    const offsets: string[] = [];
    server.use(
      http.get("*/api/v1/deliveries", ({ request }) => {
        const offset = Number(new URL(request.url).searchParams.get("offset") ?? "0");
        offsets.push(String(offset));
        return HttpResponse.json(offset === 0 ? page(200, 0) : page(3, 200));
      }),
    );

    const { result } = renderSeries();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(offsets).toEqual(["0", "200"]);
    // The final page came back short: the window was read to its end.
    expect(result.current.sampled).toBe(false);
  });

  it("flags a sample when the last page it will fetch comes back full", async () => {
    const offsets: string[] = [];
    server.use(
      http.get("*/api/v1/deliveries", ({ request }) => {
        const offset = Number(new URL(request.url).searchParams.get("offset") ?? "0");
        offsets.push(String(offset));
        return HttpResponse.json(page(200, offset));
      }),
    );

    const { result } = renderSeries();
    await waitFor(() => expect(result.current.isLoading).toBe(false), { timeout: 3_000 });

    // Five pages — the documented 1,000-row ceiling — and no sixth.
    expect(offsets).toEqual(["0", "200", "400", "600", "800"]);
    expect(result.current.sampled).toBe(true);
  });
});
