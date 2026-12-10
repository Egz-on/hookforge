"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  outcomeMatchesFilters,
  writeDeliveryFilters,
  type DeliveryFilters,
} from "@/lib/domain/delivery-filters";

import { useDeliveryStream } from "./use-delivery-stream";

/**
 * How many streamed outcomes could have changed a filtered history view since
 * it was last loaded — the count behind the board's "N new outcomes" pill.
 *
 * The board deliberately does not *apply* the stream: rows that reorder under
 * a cursor reaching for a checkbox are how a bulk replay picks the wrong
 * delivery. So the stream only *counts*, and the person decides when the view
 * moves (the pill refetches, and the new rows drop in then).
 *
 * - `null` when the stream cannot place an outcome in or out of the view (a
 *   date bound is set — see `outcomeMatchesFilters`): no count beats a guess.
 * - Tallied in a closure and published at most once a second, so a busy
 *   workspace means one render a second, not one per frame.
 * - Scoped to the view it was counted for — the filters *and* when that view
 *   was loaded (`loadedAt`) — so a filter change or any reload, whoever
 *   triggered it, shows zero at once, without a reset racing the change.
 * - At-most-once like the stream itself — a count, not a ledger. Clicking the
 *   pill refetches from REST, which is the truth either way.
 */

export interface UseNewOutcomesResult {
  /** Outcomes since the last `reset`, or `null` when the stream cannot tell. */
  count: number | null;
  /** Call when the view is reloaded. */
  reset(): void;
}

const PUBLISH_EVERY_MS = 1000;

export function useNewOutcomes(filters: DeliveryFilters, loadedAt = 0): UseNewOutcomesResult {
  const { subscribe } = useDeliveryStream();
  const key = `${writeDeliveryFilters(filters)}@${loadedAt}`;
  const [published, setPublished] = useState({ key, count: 0 });
  const tally = useRef(0);

  useEffect(() => {
    // A new view starts from zero; the render below already hides the old
    // view's count, this makes sure the next publish does not bring it back.
    tally.current = 0;

    const unsubscribe = subscribe((event) => {
      if (outcomeMatchesFilters(event, filters) === true) tally.current += 1;
    });

    const timer = window.setInterval(() => {
      const count = tally.current;
      setPublished((current) =>
        current.key === key && current.count === count ? current : { key, count },
      );
    }, PUBLISH_EVERY_MS);

    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
    // `key` serializes `filters` (plus `loadedAt`): it changes whenever they do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscribe, key]);

  const reset = useCallback(() => {
    tally.current = 0;
    setPublished({ key, count: 0 });
  }, [key]);

  const canTell = outcomeMatchesFilters({ endpointId: "", state: "" }, filters) !== null;

  return {
    count: !canTell ? null : published.key === key ? published.count : 0,
    reset,
  };
}
