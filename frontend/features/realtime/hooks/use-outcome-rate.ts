"use client";

import { useEffect, useState } from "react";

import { useDeliveryStream } from "./use-delivery-stream";

/**
 * Outcomes per second over the last `RATE_WINDOW_SECONDS`, from the live tail.
 *
 * A **sample**, and labelled as one wherever it is drawn: it starts empty when
 * the page opens and only knows what this tab heard. The stream is
 * at-most-once, so a reconnect gap shows up here as a gap — which is honest for
 * a "what is happening right now" strip, and exactly why no *number* on the
 * dashboard is derived from it (the tiles are server-computed).
 *
 * Events are tallied into a mutable bucket in the subscription closure — a
 * hundred events a second must not mean a hundred renders — and the series is
 * published once per second, which is the strip's whole frame rate.
 */

export const RATE_WINDOW_SECONDS = 40;

export interface OutcomeBucket {
  /** Outcomes that landed (2xx). */
  readonly ok: number;
  /** Failed attempts and dead-letters. */
  readonly failed: number;
}

const EMPTY_SERIES: readonly OutcomeBucket[] = Array.from({ length: RATE_WINDOW_SECONDS }, () => ({
  ok: 0,
  failed: 0,
}));

export interface UseOutcomeRateResult {
  /** Oldest first, always `RATE_WINDOW_SECONDS` long. */
  series: readonly OutcomeBucket[];
}

export function useOutcomeRate(): UseOutcomeRateResult {
  const { subscribe } = useDeliveryStream();
  const [series, setSeries] = useState<readonly OutcomeBucket[]>(EMPTY_SERIES);

  useEffect(() => {
    let bucket = { ok: 0, failed: 0 };

    const unsubscribe = subscribe((event) => {
      if (event.state === "success") bucket.ok += 1;
      else if (event.state === "failed" || event.state === "dead_letter") bucket.failed += 1;
    });

    const timer = window.setInterval(() => {
      const closed = bucket;
      bucket = { ok: 0, failed: 0 };
      setSeries((current) => [...current.slice(1), closed]);
    }, 1000);

    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [subscribe]);

  return { series };
}
