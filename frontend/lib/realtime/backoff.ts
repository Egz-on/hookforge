/**
 * Reconnect pacing for the delivery stream, kept pure so the schedule is a
 * table a test can assert rather than a behaviour it has to observe.
 *
 * Exponential ceiling with **full jitter**: the delay is drawn uniformly from
 * `[0, min(cap, base·2^attempt))`. Full rather than equal/decorrelated jitter
 * because the failure mode that matters here is the API restarting under a
 * fleet of dashboards — every client saw the same close at the same instant,
 * and anything deterministic reconnects them as the same thundering herd that
 * just went away. Randomising the *whole* interval spreads the handshakes as
 * thinly as the window allows, at the cost of the occasional near-zero delay —
 * which is fine, because one early client is a canary, not a herd.
 *
 * The RNG is a parameter for the same reason `deriveDeliveryState` takes a
 * clock: "random" is the one part of the rule that is not a pure function of
 * the attempt, and a seeded test should be able to pin it.
 */

/** First retry window: 0–1s. */
export const BASE_DELAY_MS = 1_000;

/** The ceiling every later window is clamped to. */
export const MAX_DELAY_MS = 30_000;

/**
 * How long a connection must stay open before the attempt counter resets. A
 * flapping socket that lives for two seconds at a time must keep climbing the
 * schedule; only a genuinely stable connection earns a fresh start.
 */
export const STABILITY_WINDOW_MS = 10_000;

export function nextDelayMs(
  attempt: number,
  random: () => number = Math.random,
  baseMs: number = BASE_DELAY_MS,
  capMs: number = MAX_DELAY_MS,
): number {
  const ceiling = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.floor(random() * ceiling);
}
