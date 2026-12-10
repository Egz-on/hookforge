import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NO_DELIVERY_FILTERS } from "@/lib/domain/delivery-filters";

import { useDeliveryFilters } from "./use-delivery-filters";

/**
 * The URL as the source of truth for the filters.
 *
 * The router is mocked because the assertion is about *what* this hook asks the
 * router to do — a real one would navigate a jsdom document and prove nothing —
 * and the search params are handed in per test, because that is the input under
 * test.
 */

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
let params = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/deliveries",
  useSearchParams: () => params,
}));

beforeEach(() => {
  params = new URLSearchParams();
  replace.mockClear();
});

function renderFilters(query = "") {
  params = new URLSearchParams(query);
  return renderHook(() => useDeliveryFilters());
}

describe("useDeliveryFilters", () => {
  it("reads the filters out of the query string", () => {
    const { result } = renderFilters(
      "status=success&endpoint_id=6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5",
    );

    expect(result.current.filters.status).toBe("success");
    expect(result.current.filters.endpointId).toBe("6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5");
  });

  /**
   * The search params feed both a request and a query key, so a crafted value
   * must be dropped rather than forwarded — and dropped rather than thrown on,
   * so a mangled link shows deliveries instead of an error page.
   */
  it("drops a value the server could never have answered", () => {
    const { result } = renderFilters("status=%3Cscript%3E&endpoint_id=../../etc/passwd");

    expect(result.current.filters).toEqual(NO_DELIVERY_FILTERS);
  });

  it("writes a filter change back to the URL", () => {
    const { result } = renderFilters();

    result.current.setFilters({ ...NO_DELIVERY_FILTERS, status: "dead_letter" });

    // `replace`, not `push`: stepping through a dropdown would otherwise leave
    // one history entry per selection and make Back walk the user through their
    // own filter edits.
    expect(replace).toHaveBeenCalledWith("/deliveries?status=dead_letter", { scroll: false });
  });

  it("clears back to a bare path rather than a row of empty parameters", () => {
    const { result } = renderFilters("status=success");

    result.current.clear();

    expect(replace).toHaveBeenCalledWith("/deliveries", { scroll: false });
  });

  /**
   * The filters object is a query key, so a fresh identity on every render would
   * make every render a new cache entry — the exact thing the factory exists to
   * prevent.
   */
  it("keeps one identity for one query string", () => {
    const { result, rerender } = renderFilters("status=success");
    const first = result.current.filters;

    rerender();

    expect(result.current.filters).toBe(first);
  });
});
