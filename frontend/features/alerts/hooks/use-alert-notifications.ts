"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { listAlertNotifications } from "@/lib/api/alerts";
import { toAlertNotification } from "@/lib/domain/mappers";
import type { AlertNotification } from "@/lib/domain/types";

import { alertKeys } from "../keys";

/**
 * The send/cooldown ledger, paged.
 *
 * `GET /alert-notifications` returns a **bare array** — no total, no cursor —
 * so offset pagination is the only tool the contract offers, exactly as on the
 * deliveries board. The next offset is how many rows are already held, and
 * `hasNextPage` is "the last page came back full".
 *
 * The known edge case is the same one `use-deliveries.ts` names: when the
 * final page holds *exactly* `limit` rows, one extra empty fetch happens
 * before `hasNextPage` flips false. Cheaper than a count round-trip on every
 * view of a read-only ledger.
 */

/** The contract's default page, and the one size this hook ever asks for. */
const PAGE_SIZE = 50;

const NONE: readonly AlertNotification[] = [];

export interface UseAlertNotificationsResult {
  notifications: readonly AlertNotification[];
  isLoading: boolean;
  /** True while a *further* page is in flight — the first load is `isLoading`. */
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  fetchNextPage(): void;
  error: Error | null;
  refetch(): void;
}

export function useAlertNotifications(): UseAlertNotificationsResult {
  const query = useInfiniteQuery({
    queryKey: alertKeys.notifications(),
    queryFn: async ({ pageParam, signal }) => {
      const dtos = await listAlertNotifications(
        { limit: PAGE_SIZE, offset: pageParam },
        { signal },
      );
      return dtos.map(toAlertNotification);
    },
    initialPageParam: 0,
    /**
     * The offset is derived from what has actually been received rather than
     * from `pages.length * limit`. They agree only while every page comes back
     * full — and the one time they disagree is exactly when a short page has
     * already been served, where multiplying would skip rows.
     */
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length < PAGE_SIZE
        ? undefined
        : allPages.reduce((total, page) => total + page.length, 0),
  });

  /**
   * The pages, flattened once — and de-duplicated by id. The ledger is
   * newest-first with offset pagination, so a notification that fires between
   * two page fetches shifts every row down one and the next page re-serves the
   * previous page's tail; without the dedupe that is the same alert twice in a
   * ledger someone is reading, and a duplicate React key underneath it. First
   * occurrence wins (the earlier page fetched it closer to its truth).
   * `useMemo` rather than a bare chain because the result is a prop on a list
   * that re-renders on every scroll.
   */
  const notifications = useMemo(() => {
    const pages = query.data?.pages;
    if (pages === undefined) return NONE;
    const byId = new Map<string, AlertNotification>();
    for (const page of pages) {
      for (const notification of page) {
        if (!byId.has(notification.id)) byId.set(notification.id, notification);
      }
    }
    return [...byId.values()];
  }, [query.data]);

  return {
    notifications,
    isLoading: query.isLoading,
    isFetchingNextPage: query.isFetchingNextPage,
    hasNextPage: query.hasNextPage,
    fetchNextPage: () => void query.fetchNextPage(),
    error: query.error,
    refetch: () => void query.refetch(),
  };
}
