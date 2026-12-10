import { describe, expect, it } from "vitest";

import {
  NO_DELIVERY_FILTERS,
  hasDeliveryFilters,
  outcomeMatchesFilters,
  readDeliveryFilters,
  toDateInputValue,
  toInstant,
  writeDeliveryFilters,
  type DeliveryFilters,
} from "./delivery-filters";

const ENDPOINT_ID = "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5";

function params(query: string): URLSearchParams {
  return new URLSearchParams(query);
}

describe("readDeliveryFilters — the URL is untrusted input", () => {
  it("reads the three filters the API can actually query", () => {
    const filters = readDeliveryFilters(
      params(`status=pending&endpoint_id=${ENDPOINT_ID}&since=2026-07-01`),
    );

    expect(filters.status).toBe("pending");
    expect(filters.endpointId).toBe(ENDPOINT_ID);
    expect(filters.since).toBe("2026-07-01");
  });

  /**
   * The reason this module exists. `?status=<script>` must not reach a request,
   * a query key, or a `<select>`'s value — and the answer is to *drop* it rather
   * than to throw, so a mangled link shows deliveries rather than an error page.
   */
  it("drops a status the server could not query", () => {
    expect(readDeliveryFilters(params("status=<script>alert(1)</script>")).status).toBeNull();
    expect(readDeliveryFilters(params("status=retrying")).status).toBeNull();
    expect(readDeliveryFilters(params("status=failed")).status).toBeNull();
  });

  it("drops an endpoint id that is not a UUID", () => {
    expect(readDeliveryFilters(params("endpoint_id=../../etc/passwd")).endpointId).toBeNull();
  });

  it("drops a date it cannot parse", () => {
    expect(readDeliveryFilters(params("since=yesterday&until=")).since).toBeNull();
    expect(readDeliveryFilters(params("since=yesterday&until=")).until).toBeNull();
  });

  it("reads an absent query string as no filters at all", () => {
    expect(readDeliveryFilters(params(""))).toEqual(NO_DELIVERY_FILTERS);
    expect(hasDeliveryFilters(NO_DELIVERY_FILTERS)).toBe(false);
  });
});

describe("writeDeliveryFilters", () => {
  it("round-trips through the reader", () => {
    const filters: DeliveryFilters = {
      status: "dead_letter",
      endpointId: ENDPOINT_ID,
      since: "2026-07-01T00:00:00.000Z",
      until: null,
    };

    expect(readDeliveryFilters(params(writeDeliveryFilters(filters)))).toEqual(filters);
  });

  /**
   * An empty query string rather than `?status=&endpoint_id=`: clearing the form
   * should get the address back to something a person can read and paste.
   */
  it("writes nothing at all for empty filters", () => {
    expect(writeDeliveryFilters(NO_DELIVERY_FILTERS)).toBe("");
  });

  it("spells the same filters the same way every time", () => {
    const a: DeliveryFilters = { ...NO_DELIVERY_FILTERS, status: "success" };
    const b: DeliveryFilters = { endpointId: null, until: null, since: null, status: "success" };

    expect(writeDeliveryFilters(a)).toBe(writeDeliveryFilters(b));
  });
});

describe("toInstant — a date input is not an instant", () => {
  it("expands `until` to the start of the next day, so the chosen day is included", () => {
    const since = new Date(toInstant("2026-07-21", "since"));
    const until = new Date(toInstant("2026-07-21", "until"));

    expect(since.getDate()).toBe(21);
    expect(since.getHours()).toBe(0);
    expect(until.getDate()).toBe(22);
    expect(until.getHours()).toBe(0);
  });

  it("reads a bare date as local midnight, not as UTC midnight", () => {
    const local = new Date(2026, 6, 21).toISOString();
    expect(toInstant("2026-07-21", "since")).toBe(local);
  });

  it("leaves a full timestamp alone", () => {
    expect(toInstant("2026-07-21T09:14:22.418Z", "since")).toBe("2026-07-21T09:14:22.418Z");
  });

  it("round-trips back to the day the user picked", () => {
    expect(toDateInputValue(toInstant("2026-07-21", "since"), "since")).toBe("2026-07-21");
    expect(toDateInputValue(toInstant("2026-07-21", "until"), "until")).toBe("2026-07-21");
  });

  it("shows nothing for an absent or unreadable bound", () => {
    expect(toDateInputValue(null, "since")).toBe("");
    expect(toDateInputValue("not-a-time", "until")).toBe("");
  });
});

describe("outcomeMatchesFilters — what the stream can and cannot say about a view", () => {
  const OTHER_ENDPOINT = "b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403";
  const outcome = (state: string, endpointId = ENDPOINT_ID) => ({ state, endpointId });

  it("counts every outcome for an unfiltered view", () => {
    expect(outcomeMatchesFilters(outcome("success"), NO_DELIVERY_FILTERS)).toBe(true);
    expect(outcomeMatchesFilters(outcome("dead_letter"), NO_DELIVERY_FILTERS)).toBe(true);
  });

  it("keeps to the filtered endpoint", () => {
    const filters = { ...NO_DELIVERY_FILTERS, endpointId: ENDPOINT_ID };
    expect(outcomeMatchesFilters(outcome("success"), filters)).toBe(true);
    expect(outcomeMatchesFilters(outcome("success", OTHER_ENDPOINT), filters)).toBe(false);
  });

  it("maps an outcome to the status its row lands in — a failed attempt stays pending", () => {
    const pending = { ...NO_DELIVERY_FILTERS, status: "pending" as const };
    const success = { ...NO_DELIVERY_FILTERS, status: "success" as const };
    const dead = { ...NO_DELIVERY_FILTERS, status: "dead_letter" as const };

    expect(outcomeMatchesFilters(outcome("failed"), pending)).toBe(true);
    expect(outcomeMatchesFilters(outcome("failed"), success)).toBe(false);
    expect(outcomeMatchesFilters(outcome("success"), success)).toBe(true);
    expect(outcomeMatchesFilters(outcome("dead_letter"), dead)).toBe(true);
    expect(outcomeMatchesFilters(outcome("dead_letter"), pending)).toBe(false);
  });

  it("refuses to guess once a date bound is set — frames carry no event time", () => {
    expect(
      outcomeMatchesFilters(outcome("success"), { ...NO_DELIVERY_FILTERS, since: "2026-07-01" }),
    ).toBeNull();
    expect(
      outcomeMatchesFilters(outcome("success"), { ...NO_DELIVERY_FILTERS, until: "2026-07-21" }),
    ).toBeNull();
  });
});
