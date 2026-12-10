"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { listDeliveries } from "@/lib/api/deliveries";
import type { DeliveryListQueryDto } from "@/lib/api/dto";
import {
  DELIVERIES_PAGE_SIZE,
  toInstant,
  type DeliveryFilters,
} from "@/lib/domain/delivery-filters";
import { toDelivery } from "@/lib/domain/mappers";
import type { Delivery } from "@/lib/domain/types";

import { deliveryKeys } from "../keys";

/**
 * The deliveries board, paged.
 *
 * `GET /deliveries` returns a **bare array** — no total, no cursor — so offset
 * pagination is not a preference, it is the only tool the contract offers. The
 * next offset is how many rows are already held, and `hasNextPage` is "the last
 * page came back full".
 *
 * The known edge case is worth naming rather than hiding: when the final page
 * holds *exactly* `limit` rows, one extra empty fetch happens before
 * `hasNextPage` flips false. That is cheaper than a count round-trip on every
 * view, and a real total pairs with the live feed in Phase 4.
 */

const NONE: readonly Delivery[] = [];

/**
 * View-model filters → the contract's query string.
 *
 * The date bounds are widened here rather than in the form, because "until 21
 * July" has to mean *through* the 21st and the backend's `until` is exclusive —
 * a translation that belongs beside the request, not beside an `<input>`.
 */
function toQuery(filters: DeliveryFilters, offset: number): DeliveryListQueryDto {
  return {
    limit: DELIVERIES_PAGE_SIZE,
    offset,
    // `null` is dropped by `buildUrl` rather than sent as the string "null", so
    // an unset filter simply does not appear in the URL.
    ...(filters.status === null ? null : { status: filters.status }),
    ...(filters.endpointId === null ? null : { endpoint_id: filters.endpointId }),
    ...(filters.since === null ? null : { since: toInstant(filters.since, "since") }),
    ...(filters.until === null ? null : { until: toInstant(filters.until, "until") }),
  };
}

export interface UseDeliveriesResult {
  deliveries: readonly Delivery[];
  isLoading: boolean;
  /** True while a *further* page is in flight — the first load is `isLoading`. */
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  fetchNextPage(): void;
  error: Error | null;
  refetch(): void;
  isRefetching: boolean;
  /**
   * When the rows on screen were last loaded (epoch ms; `0` before the first).
   * The board's "new outcomes" count is scoped to it, so any reload — the
   * pill, Refresh, a replay's invalidation, a reconnect's reconcile — clears
   * the count, not only the ones the pill knows about.
   */
  dataUpdatedAt: number;
}

export function useDeliveries(filters: DeliveryFilters): UseDeliveriesResult {
  const query = useInfiniteQuery({
    queryKey: deliveryKeys.list(filters),
    /**
     * Mapped here, with one `now` for the whole page, so two rows a millisecond
     * apart cannot land on opposite sides of the same boundary.
     *
     * The clock is read at **fetch** time and not at render time, and it has to
     * be: a value derived from `Date.now()` during a render is unstable by
     * definition — React may re-render at any moment and the row would change
     * under the user with nothing to explain it (the `react-hooks/purity` rule
     * says exactly this). The consequence is that `retrying` carries the same
     * staleness as the `attempt_count` beside it, which is the honest answer:
     * it *is* part of the row, not a live clock painted on top of one. The
     * client's `staleTime` and the board's refresh are what move it on until
     * the wire feed lands in Phase 4.
     */
    queryFn: async ({ pageParam, signal }) => {
      const dtos = await listDeliveries(toQuery(filters, pageParam), { signal });
      const now = Date.now();
      return dtos.map((dto) => toDelivery(dto, now));
    },
    initialPageParam: 0,
    /**
     * The offset is derived from what has actually been received rather than
     * from `pages.length * limit`. They agree only while every page comes back
     * full — and the one time they disagree is exactly when a short page has
     * already been served, where multiplying would skip rows.
     */
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length < DELIVERIES_PAGE_SIZE
        ? undefined
        : allPages.reduce((total, page) => total + page.length, 0),
  });

  /**
   * The pages, flattened once. `useMemo` rather than a bare `.flat()` because
   * the result is a prop on a list that re-renders on every scroll — a new array
   * identity each render would defeat every memo below it.
   */
  const deliveries = useMemo(() => query.data?.pages.flat() ?? NONE, [query.data]);

  return {
    deliveries,
    isLoading: query.isLoading,
    isFetchingNextPage: query.isFetchingNextPage,
    hasNextPage: query.hasNextPage,
    fetchNextPage: () => void query.fetchNextPage(),
    error: query.error,
    refetch: () => void query.refetch(),
    // The manual-refresh affordance that stands in for the WebSocket feed until
    // Phase 4 — deliberately a button rather than a poll, so a board nobody is
    // watching costs nothing.
    isRefetching: query.isRefetching,
    dataUpdatedAt: query.dataUpdatedAt,
  };
}
