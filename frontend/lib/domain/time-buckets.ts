import type { Delivery } from "./types";

/**
 * Client-side time-series derivation — the honest substitute for the endpoint
 * the contract does not have.
 *
 * The backend exposes scalar rollups only, so the analytics charts bucket the
 * deliveries list themselves. Two limits follow, and both are printed on the
 * charts rather than hidden here:
 *
 * 1. **It is a windowed sample.** `GET /deliveries` caps a page at 200 rows
 *    and returns no total, so a busy window may exceed what the series hook is
 *    willing to page through; the caller flags that and the chart says so.
 * 2. **Only completed outcomes have a time.** `DeliveryResponse` carries no
 *    `created_at` — the `since`/`until` filter runs on the joined event's
 *    timestamp, which never reaches the client — so `completedAt` is the one
 *    instant a row can be bucketed by. Pending/retrying rows are therefore
 *    counted in tiles, not plotted on the axis, and the series is a chart of
 *    *outcomes over time*, which is what an operator watching failures wants
 *    anyway.
 *
 * Percentiles here are nearest-rank over the sampled window — legitimate for a
 * trend line, junior to the server's `percentile_cont` tiles above the chart.
 * The split is deliberate and the page labels it.
 */

export interface TimeBucket {
  /** Inclusive start of the bucket, epoch ms. */
  readonly startMs: number;
  /** Exclusive end, epoch ms. */
  readonly endMs: number;
  readonly success: number;
  readonly deadLetter: number;
  /** Completed outcomes in the bucket (`success + deadLetter`). */
  readonly total: number;
  /** `success / total` as 0–100, or null for an empty bucket (0% would lie). */
  readonly successRate: number | null;
  readonly p50LatencyMs: number | null;
  readonly p95LatencyMs: number | null;
}

/**
 * A width that yields a readable axis for the span: roughly 12–30 buckets for
 * every preset, snapping to units a tick label can name.
 */
export function bucketWidthMs(spanMs: number): number {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;

  if (spanMs <= 2 * HOUR) return 5 * MINUTE;
  if (spanMs <= 30 * HOUR) return HOUR;
  if (spanMs <= 8 * DAY) return 6 * HOUR;
  return DAY;
}

/** Nearest-rank percentile over an unsorted sample; null when the sample is empty. */
export function percentile(values: readonly number[], fraction: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
  return sorted[rank] ?? null;
}

/**
 * Fold deliveries into a complete bucket lattice over `[sinceMs, untilMs)`.
 *
 * The lattice is always full — an hour with nothing in it is a zero bar the
 * eye can read, not a gap the line silently skips. Rows without a
 * `completedAt` (still pending) or outside the window are dropped; rows whose
 * state is neither `success` nor `dead_letter` cannot occur once `completedAt`
 * is set, but the guard keeps the invariant local instead of trusting it.
 */
export function bucketize(
  deliveries: readonly Delivery[],
  sinceMs: number,
  untilMs: number,
  widthMs: number = bucketWidthMs(untilMs - sinceMs),
): TimeBucket[] {
  if (untilMs <= sinceMs || widthMs <= 0) return [];

  const bucketCount = Math.ceil((untilMs - sinceMs) / widthMs);
  const success = new Array<number>(bucketCount).fill(0);
  const deadLetter = new Array<number>(bucketCount).fill(0);
  const latencies: number[][] = Array.from({ length: bucketCount }, () => []);

  for (const delivery of deliveries) {
    if (delivery.completedAt === null) continue;
    const at = delivery.completedAt.getTime();
    if (at < sinceMs || at >= untilMs) continue;

    const index = Math.floor((at - sinceMs) / widthMs);
    if (delivery.state === "success") success[index] = (success[index] ?? 0) + 1;
    else if (delivery.state === "dead_letter") deadLetter[index] = (deadLetter[index] ?? 0) + 1;
    else continue;

    if (delivery.lastLatencyMs !== null) latencies[index]?.push(delivery.lastLatencyMs);
  }

  return Array.from({ length: bucketCount }, (_, index) => {
    const won = success[index] ?? 0;
    const lost = deadLetter[index] ?? 0;
    const total = won + lost;
    const sample = latencies[index] ?? [];

    return {
      startMs: sinceMs + index * widthMs,
      endMs: Math.min(untilMs, sinceMs + (index + 1) * widthMs),
      success: won,
      deadLetter: lost,
      total,
      successRate: total === 0 ? null : (won / total) * 100,
      p50LatencyMs: percentile(sample, 0.5),
      p95LatencyMs: percentile(sample, 0.95),
    };
  });
}
