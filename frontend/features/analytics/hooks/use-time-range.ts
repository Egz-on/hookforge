"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";

import { readTimeRange, writeTimeRange, type TimeRange } from "@/lib/domain/time-range";

/**
 * The URL is the analytics window.
 *
 * Same contract as `useDeliveryFilters`, for the same two reasons. A chart
 * somebody screenshots and shares has to mean the same window to whoever opens
 * the link, so the range lives in the address bar rather than in a `useState`
 * that dies with the tab. And the params are input from outside the app —
 * `readTimeRange` is where a mangled `?range=…&from=…` gets dropped back to the
 * default instead of feeding a query key and a request.
 */

export interface UseTimeRangeResult {
  range: TimeRange;
  setRange(next: TimeRange): void;
}

export function useTimeRange(): UseTimeRangeResult {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  /**
   * Memoised on the *serialised* params rather than on the object Next hands
   * back: `useSearchParams` returns a new instance on every navigation, and the
   * range is a query key — a fresh identity each render would make every render
   * a new cache entry.
   */
  const serialised = searchParams.toString();
  const range = useMemo(() => readTimeRange(new URLSearchParams(serialised)), [serialised]);

  const setRange = useCallback(
    (next: TimeRange) => {
      const query = writeTimeRange(next);

      /**
       * `replace`, not `push`: stepping through the presets would otherwise
       * leave one history entry per click, and Back would walk the user through
       * their own range edits instead of returning them to where they came
       * from. `scroll: false` because a window change re-draws the charts in
       * place — it is not a navigation to a new page.
       */
      router.replace(query === "" ? pathname : `${pathname}?${query}`, { scroll: false });
    },
    [router, pathname],
  );

  return { range, setRange };
}
