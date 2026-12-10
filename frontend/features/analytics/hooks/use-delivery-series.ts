"use client";

import { useQuery } from "@tanstack/react-query";

import { listDeliveries } from "@/lib/api/deliveries";
import { toDelivery } from "@/lib/domain/mappers";
import { bucketize, type TimeBucket } from "@/lib/domain/time-buckets";
import { resolveTimeRange, type TimeRange } from "@/lib/domain/time-range";
import type { Delivery } from "@/lib/domain/types";

import { analyticsKeys } from "../keys";

/**
 * The derived time-series — the honest substitute for the endpoint the contract
 * does not have (faza4 §E).
 *
 * The backend exposes scalar rollups only, so the trend charts bucket
 * `GET /deliveries` themselves. That makes this a **windowed sample**, and the
 * limit is surfaced rather than hidden: the list caps a page at 200 rows with
 * no total, so the hook pages up to `MAX_SERIES_PAGES` and reports `sampled`
 * when the last page it fetched came back full — a further page *may* exist,
 * and the chart says so instead of quietly plotting a truncated window as the
 * whole story. The headline tiles above the charts stay on the
 * server-computed `/analytics/overview` numbers, which is the authoritative
 * half of the split.
 */

/** The contract's page cap; anything smaller would just mean more round-trips. */
const SERIES_PAGE_SIZE = 200;

/**
 * Five pages — a 1,000-outcome ceiling. Enough rows for every bucket a preset
 * can draw, small enough that opening the analytics page never turns into an
 * unbounded crawl of a busy workspace's history.
 */
const MAX_SERIES_PAGES = 5;

export interface DeliverySeries {
  readonly buckets: readonly TimeBucket[];
  /** True when the window may hold more rows than were fetched — say so on the chart. */
  readonly sampled: boolean;
}

const EMPTY: DeliverySeries = { buckets: [], sampled: false };

export interface UseDeliverySeriesResult {
  buckets: readonly TimeBucket[];
  sampled: boolean;
  isLoading: boolean;
  error: Error | null;
  refetch(): void;
}

export function useDeliverySeries(range: TimeRange): UseDeliverySeriesResult {
  const query = useQuery({
    queryKey: analyticsKeys.series(range),
    /**
     * The range is resolved to concrete instants **once, at fetch time** — one
     * clock read for the request bounds, the bucket lattice and the axis, so
     * all three agree on the same "now". Resolving during render would be an
     * impure read (`react-hooks/purity`), and resolving per page would let a
     * slow crawl's later pages ask for a window the earlier pages were not
     * cut from.
     */
    queryFn: async ({ signal }) => {
      const { sinceMs, untilMs } = resolveTimeRange(range);
      const since = new Date(sinceMs).toISOString();
      const until = new Date(untilMs).toISOString();

      const rows: Delivery[] = [];
      let lastPageFull = false;

      for (let page = 0; page < MAX_SERIES_PAGES; page += 1) {
        const dtos = await listDeliveries(
          { limit: SERIES_PAGE_SIZE, offset: page * SERIES_PAGE_SIZE, since, until },
          { signal },
        );
        // One `now` per page, exactly as `useDeliveries` maps: two rows a
        // millisecond apart must not land on opposite sides of one boundary.
        const now = Date.now();
        for (const dto of dtos) rows.push(toDelivery(dto, now));

        lastPageFull = dtos.length === SERIES_PAGE_SIZE;
        if (!lastPageFull) break;
      }

      return {
        buckets: bucketize(rows, sinceMs, untilMs),
        // A full final page means the cap was hit with a further page possibly
        // waiting — the one case where the series is provably incomplete.
        sampled: lastPageFull,
      } satisfies DeliverySeries;
    },
    /**
     * 30s: the buckets are a derived sample, not the authoritative tiles — a
     * chart half a minute behind is fine, five crawls a minute is not.
     */
    staleTime: 30_000,
    /**
     * The chart's own liveness. Without it a mounted trend is a mount-time
     * snapshot forever: `refetchOnWindowFocus` is globally off, and until a
     * reconnect sweeps the analytics namespace nothing else touches this key —
     * so an operator watching an incident would see the tiles move while the
     * charts beside them stayed frozen. Same cadence as the overview, and the
     * preset windows are clock-relative anyway ("the last 24h" is a different
     * window every minute).
     */
    refetchInterval: 60_000,
  });

  const series = query.data ?? EMPTY;

  return {
    buckets: series.buckets,
    sampled: series.sampled,
    isLoading: query.isLoading,
    error: query.error,
    refetch: () => void query.refetch(),
  };
}
