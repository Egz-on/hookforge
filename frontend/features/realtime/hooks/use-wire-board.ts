"use client";

import { useEffect, useRef, useState } from "react";

import type { LiveDeliveryEvent } from "@/lib/domain/types";

import { useDeliveryStream } from "./use-delivery-stream";

/**
 * The stream folded into renderable state without thrashing React.
 *
 * A busy workspace can emit hundreds of outcomes a second, and a `setState`
 * per event would re-render the dashboard hundreds of times a second to show
 * a feed no eye can read at that rate. So events land in a plain array ref and
 * are committed by a single `requestAnimationFrame` callback: however many
 * frames arrive between two paints, React sees exactly one update (faza4.md
 * § H). Everything that mutates per event — the buffer, the scheduled frame —
 * lives in refs, the same register discipline the canvas board uses.
 *
 * The row list is a bounded ring: newest first, capped at
 * `LIVE_FEED_CAPACITY`. The bound is not only memory hygiene — it is what
 * keeps the feed's DOM constant, which is why `LiveFeed` needs no
 * virtualization: a hundred `<li>`s is a cheap render, and it never grows.
 * The counters keep counting past eviction, because "since you opened this
 * page" is the sentence they answer.
 */

export const LIVE_FEED_CAPACITY = 100;

export interface WireBoardCounters {
  readonly success: number;
  /** Transient wire-only failures — retries still ahead (see `LiveDeliveryEvent`). */
  readonly failed: number;
  readonly deadLetter: number;
}

export interface UseWireBoardResult {
  /** Newest first, at most `LIVE_FEED_CAPACITY` rows. */
  rows: readonly LiveDeliveryEvent[];
  /** Outcomes seen since mount — evicted rows stay counted. */
  counters: WireBoardCounters;
}

const EMPTY_BOARD: UseWireBoardResult = {
  rows: [],
  counters: { success: 0, failed: 0, deadLetter: 0 },
};

/** One batch folded in: newest events go on top, the tail falls off the ring. */
function fold(
  previous: UseWireBoardResult,
  arrived: readonly LiveDeliveryEvent[],
): UseWireBoardResult {
  const rows = [...arrived].reverse().concat(previous.rows).slice(0, LIVE_FEED_CAPACITY);

  let { success, failed, deadLetter } = previous.counters;
  for (const event of arrived) {
    if (event.state === "success") success += 1;
    else if (event.state === "failed") failed += 1;
    else if (event.state === "dead_letter") deadLetter += 1;
  }

  return { rows, counters: { success, failed, deadLetter } };
}

export function useWireBoard(): UseWireBoardResult {
  const { subscribe } = useDeliveryStream();

  const [board, setBoard] = useState<UseWireBoardResult>(EMPTY_BOARD);

  /**
   * A new `subscribe` identity means a new feed — a workspace switch, or the
   * session ending — and rows buffered under the old scope must not survive
   * into the new one. Reset *during* render with a guard (the documented
   * adjust-state-on-prop-change pattern) rather than in the effect below,
   * where a synchronous `setState` is both forbidden and one paint too late:
   * the old workspace's rows would flash under the new workspace's name.
   */
  const [source, setSource] = useState(() => subscribe);
  if (source !== subscribe) {
    setSource(() => subscribe);
    setBoard(EMPTY_BOARD);
  }

  const pendingRef = useRef<LiveDeliveryEvent[]>([]);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    const flush = () => {
      frameRef.current = null;
      const arrived = pendingRef.current;
      if (arrived.length === 0) return;
      pendingRef.current = [];
      // Functional update: the committed board is the previous flush's, and a
      // stale closure here would silently drop a batch.
      setBoard((previous) => fold(previous, arrived));
    };

    const unsubscribe = subscribe((event) => {
      pendingRef.current.push(event);
      if (frameRef.current !== null) return;
      if (typeof requestAnimationFrame === "function") {
        frameRef.current = requestAnimationFrame(flush);
      } else {
        // No frame clock to coalesce on (a headless DOM): commit immediately
        // rather than never. Correct, just uncoalesced.
        flush();
      }
    });

    return () => {
      unsubscribe();
      if (frameRef.current !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameRef.current);
      }
      frameRef.current = null;
      pendingRef.current = [];
    };
  }, [subscribe]);

  return board;
}
