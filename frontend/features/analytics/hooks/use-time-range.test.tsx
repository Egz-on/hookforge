import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_TIME_RANGE } from "@/lib/domain/time-range";

import { useTimeRange } from "./use-time-range";

/**
 * The URL as the source of truth for the analytics window — the same contract
 * `use-delivery-filters` proves for the deliveries board, against the same
 * mocked router: the assertion is about *what* this hook asks the router to
 * do, and the search params are the input under test.
 */

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
let params = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/analytics",
  useSearchParams: () => params,
}));

beforeEach(() => {
  params = new URLSearchParams();
  replace.mockClear();
});

function renderRange(query = "") {
  params = new URLSearchParams(query);
  return renderHook(() => useTimeRange());
}

describe("useTimeRange", () => {
  it("reads the range out of the query string", () => {
    const { result } = renderRange("range=7d");

    expect(result.current.range).toEqual({ preset: "7d", since: null, until: null });
  });

  it("reads a custom range with both bounds", () => {
    const { result } = renderRange("range=custom&from=2026-07-01&to=2026-07-21");

    expect(result.current.range).toEqual({
      preset: "custom",
      since: "2026-07-01",
      until: "2026-07-21",
    });
  });

  /**
   * The params feed a request and a query key, so anything unreadable is
   * dropped back to the default rather than forwarded — and a custom missing a
   * bound is a broken link, not a smaller custom range.
   */
  it("drops a custom range whose bounds do not survive validation", () => {
    const { result } = renderRange("range=custom&from=%3Cscript%3E&to=2026-07-21");

    expect(result.current.range).toEqual(DEFAULT_TIME_RANGE);
  });

  it("writes a range change back to the URL", () => {
    const { result } = renderRange();

    result.current.setRange({ preset: "1h", since: null, until: null });

    // `replace`, not `push`: stepping through the presets must not leave one
    // history entry per click.
    expect(replace).toHaveBeenCalledWith("/analytics?range=1h", { scroll: false });
  });

  it("writes the default range as a bare path rather than a row of parameters", () => {
    const { result } = renderRange("range=7d");

    result.current.setRange(DEFAULT_TIME_RANGE);

    expect(replace).toHaveBeenCalledWith("/analytics", { scroll: false });
  });

  /**
   * The range object is a query key, so a fresh identity on every render would
   * make every render a new cache entry.
   */
  it("keeps one identity for one query string", () => {
    const { result, rerender } = renderRange("range=7d");
    const first = result.current.range;

    rerender();

    expect(result.current.range).toBe(first);
  });
});
