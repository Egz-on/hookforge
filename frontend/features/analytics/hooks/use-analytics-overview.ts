"use client";

import { useQuery } from "@tanstack/react-query";

import { getAnalyticsOverview } from "@/lib/api/analytics";
import { toAnalyticsOverview } from "@/lib/domain/mappers";
import type { AnalyticsOverview } from "@/lib/domain/types";

import { analyticsKeys } from "../keys";

/**
 * The workspace's headline numbers — the *authoritative* side of the analytics
 * page and the dashboard tiles. Server-computed, no parameters (the contract
 * has no time-range), so the whole hook is one cached read.
 *
 * Liveness comes from two directions: the realtime provider invalidates this
 * key on every (re)connect and nudges it while outcomes stream in, and a slow
 * `refetchInterval` backstops a tab whose socket is quietly wedged. The
 * interval is deliberately long — the stream is the fast path, and the tiles
 * going stale by a minute is better than every open dashboard polling hard.
 */
export interface UseAnalyticsOverviewResult {
  overview: AnalyticsOverview | null;
  isLoading: boolean;
  error: Error | null;
  refetch(): void;
}

export function useAnalyticsOverview(): UseAnalyticsOverviewResult {
  const query = useQuery({
    queryKey: analyticsKeys.overview(),
    queryFn: async ({ signal }) => toAnalyticsOverview(await getAnalyticsOverview({ signal })),
    refetchInterval: 60_000,
  });

  return {
    overview: query.data ?? null,
    isLoading: query.isLoading,
    error: query.error,
    refetch: () => void query.refetch(),
  };
}
