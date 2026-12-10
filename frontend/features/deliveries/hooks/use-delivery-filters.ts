"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";

import {
  NO_DELIVERY_FILTERS,
  readDeliveryFilters,
  writeDeliveryFilters,
  type DeliveryFilters,
} from "@/lib/domain/delivery-filters";

/**
 * The URL is the filter state.
 *
 * Not a `useState` mirrored into the address bar — the address bar itself, read
 * on every render. That is what makes a filtered board shareable, reloadable and
 * survivable across a Back press, and it is why there is no second copy of the
 * truth to keep in step.
 *
 * The parse is the security half. Search params are input from outside the app,
 * and they feed both an API request and a TanStack Query key; `readDeliveryFilters`
 * is where a crafted `?status=<script>` is dropped rather than forwarded. This
 * hook never sees a raw string.
 */

export interface UseDeliveryFiltersResult {
  filters: DeliveryFilters;
  setFilters(next: DeliveryFilters): void;
  clear(): void;
}

export function useDeliveryFilters(): UseDeliveryFiltersResult {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  /**
   * Memoised on the *serialised* params rather than on the object Next hands
   * back: `useSearchParams` returns a new instance on every navigation, and the
   * filters object is a query key — a fresh identity each render would make
   * every render a new cache entry.
   */
  const serialised = searchParams.toString();
  const filters = useMemo(() => readDeliveryFilters(new URLSearchParams(serialised)), [serialised]);

  const setFilters = useCallback(
    (next: DeliveryFilters) => {
      const query = writeDeliveryFilters(next);

      /**
       * `replace`, not `push`. Typing into a date field or stepping through a
       * status dropdown would otherwise leave one history entry per keystroke,
       * and Back would walk the user through their own filter edits instead of
       * returning them to where they came from.
       *
       * `scroll: false` because the list is already scrolled to where the user
       * was reading, and a filter change is not a navigation to a new page.
       */
      router.replace(query === "" ? pathname : `${pathname}?${query}`, { scroll: false });
    },
    [router, pathname],
  );

  const clear = useCallback(() => setFilters(NO_DELIVERY_FILTERS), [setFilters]);

  return { filters, setFilters, clear };
}
