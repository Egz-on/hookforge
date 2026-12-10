"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";

import {
  NO_AUDIT_FILTERS,
  readAuditFilters,
  writeAuditFilters,
  type AuditFilters,
} from "@/lib/domain/audit-filters";

/**
 * The URL is the filter state.
 *
 * Not a `useState` mirrored into the address bar — the address bar itself, read
 * on every render. That is what makes a filtered ledger shareable, reloadable
 * and survivable across a Back press, and it is why there is no second copy of
 * the truth to keep in step. An admin pasting "here is everything that touched
 * the member list in July" into a channel is the whole feature.
 *
 * The parse is the security half. Search params are input from outside the app,
 * and they feed both an API request and a TanStack Query key;
 * `readAuditFilters` is where a crafted `?action=<script>` is dropped rather
 * than forwarded. This hook never sees a raw string.
 */

export interface UseAuditFiltersResult {
  filters: AuditFilters;
  setFilters(next: AuditFilters): void;
  clear(): void;
}

export function useAuditFilters(): UseAuditFiltersResult {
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
  const filters = useMemo(() => readAuditFilters(new URLSearchParams(serialised)), [serialised]);

  const setFilters = useCallback(
    (next: AuditFilters) => {
      const query = writeAuditFilters(next);

      /**
       * `replace`, not `push`. Stepping through the action dropdown would
       * otherwise leave one history entry per selection, and Back would walk
       * the user through their own filter edits instead of returning them to
       * where they came from.
       *
       * `scroll: false` because the ledger is already scrolled to where the
       * user was reading, and a filter change is not a navigation to a new
       * page.
       */
      router.replace(query === "" ? pathname : `${pathname}?${query}`, { scroll: false });
    },
    [router, pathname],
  );

  const clear = useCallback(() => setFilters(NO_AUDIT_FILTERS), [setFilters]);

  return { filters, setFilters, clear };
}
