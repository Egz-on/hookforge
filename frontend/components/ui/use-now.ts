"use client";

import { useSyncExternalStore } from "react";

/**
 * The current time, as something a component may legally render.
 *
 * `Date.now()` in a render body is an impure read: React can re-render at any
 * moment, so the value changes with nothing to explain it, and two components
 * rendering "3 minutes ago" from the same timestamp can disagree. The clock is
 * therefore modelled as what it actually is — an **external store** that changes
 * on its own — and read through `useSyncExternalStore`, which is the hook that
 * exists for exactly that shape.
 *
 * It also fixes the thing a one-shot read gets wrong: "in 4 minutes" on a
 * delivery in backoff should become "in 3 minutes", and with a frozen clock it
 * only would if something else happened to re-render.
 *
 * One interval for the whole document rather than one per component. A board
 * with fifty relative timestamps on it would otherwise run fifty timers to
 * compute fifty copies of the same number.
 */

/** Coarse on purpose: nothing here renders seconds, and a 1s tick would re-render the board sixty times a minute for nothing. */
const TICK_MS = 30_000;

/**
 * `0` until the first subscription, and that is what makes SSR agree with
 * hydration: a real timestamp read during a server render would differ from the
 * one the browser reads a moment later, and every relative time on the page
 * would be a hydration mismatch. Callers render an absolute date until the
 * store starts, one commit later.
 */
let now = 0;

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  if (timer === null) {
    // Read once on the way up, so the first tick does not have to wait out a
    // whole interval before the page stops saying "just now" to everything.
    // React re-reads the snapshot after `subscribe` returns, which is what turns
    // this into a re-render rather than a value nobody is told about.
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      // Copied before iterating: a listener that unsubscribes itself while being
      // notified would otherwise mutate the set mid-iteration.
      for (const notify of [...listeners]) notify();
    }, TICK_MS);
  }

  return () => {
    listeners.delete(listener);

    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
      // Reset, so a page that mounts a timestamp again later starts from the
      // same "not yet known" state the very first render had rather than from a
      // reading taken before the last one unmounted.
      now = 0;
    }
  };
}

function getSnapshot(): number {
  return now;
}

/** The server has no clock to share, and saying so is what keeps hydration quiet. */
function getServerSnapshot(): number {
  return 0;
}

export function useNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
