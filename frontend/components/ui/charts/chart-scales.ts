import { scaleLinear, scaleUtc, type ScaleLinear, type ScaleTime } from "d3-scale";
import { area, line } from "d3-shape";

import type { TimeBucket } from "@/lib/domain/time-buckets";

/**
 * The maths the three charts share — scales, path builders, tick formatting —
 * and nothing else. Presentational-only on purpose: this module may compute a
 * pixel from a bucket, never fetch one, so it stays importable from the ui
 * layer without dragging a data dependency in with it.
 *
 * d3-scale/d3-shape and no chart framework: the charts are a few dozen SVG
 * elements each, and a framework would own their DOM — which is exactly the
 * part the design system needs to own (tokens, density, reduced motion).
 */

/**
 * One logical coordinate system for every chart. The SVG scales to its
 * container through `viewBox`, so this is a drawing resolution, not a layout
 * width — keeping it constant is what lets the pointer maths in the tooltip
 * hook convert a client offset with one ratio.
 */
export const VIEW_WIDTH = 640;

/**
 * Room for the axes, not padding: the left column holds the value labels, the
 * bottom row the time ticks. Charts draw inside the remainder.
 */
export const CHART_MARGIN = { top: 8, right: 12, bottom: 24, left: 48 } as const;

export interface PlotArea {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly viewWidth: number;
  readonly viewHeight: number;
}

export function plotArea(height: number): PlotArea {
  return {
    left: CHART_MARGIN.left,
    top: CHART_MARGIN.top,
    width: VIEW_WIDTH - CHART_MARGIN.left - CHART_MARGIN.right,
    height: height - CHART_MARGIN.top - CHART_MARGIN.bottom,
    viewWidth: VIEW_WIDTH,
    viewHeight: height,
  };
}

/**
 * UTC rather than local time on the scale itself: the bucket bounds are epoch
 * milliseconds and the axis *labels* are what get localised, so the scale must
 * not shift the geometry under them.
 */
export function timeScale(
  buckets: readonly TimeBucket[],
  width: number,
): ScaleTime<number, number> {
  const first = buckets[0];
  const last = buckets[buckets.length - 1];
  return scaleUtc()
    .domain([new Date(first?.startMs ?? 0), new Date(last?.endMs ?? 1)])
    .range([0, width]);
}

/**
 * `.nice()` so the top gridline lands on a round number rather than on the
 * tallest bar; the `?? 1` keeps an all-zero window from producing a degenerate
 * [0, 0] domain where every bar and the axis collapse onto one line.
 */
export function countScale(
  buckets: readonly TimeBucket[],
  height: number,
): ScaleLinear<number, number> {
  const max = Math.max(...buckets.map((bucket) => bucket.total), 0);
  return scaleLinear()
    .domain([0, max > 0 ? max : 1])
    .nice()
    .range([height, 0]);
}

export function latencyScale(
  buckets: readonly TimeBucket[],
  height: number,
): ScaleLinear<number, number> {
  const max = Math.max(
    ...buckets.map((bucket) => bucket.p95LatencyMs ?? bucket.p50LatencyMs ?? 0),
    0,
  );
  return scaleLinear()
    .domain([0, max > 0 ? max : 1])
    .nice()
    .range([height, 0]);
}

/** 0–100 fixed, never fitted: a success-rate axis that zooms into 97–100 lies. */
export function rateScale(height: number): ScaleLinear<number, number> {
  return scaleLinear().domain([0, 100]).range([height, 0]);
}

/** A point series is anchored to the middle of its bucket, not to an edge. */
export function bucketMidMs(bucket: TimeBucket): number {
  return (bucket.startMs + bucket.endMs) / 2;
}

/**
 * A line with holes where the value is null. `defined()` is the whole reason
 * d3-shape is here: an empty bucket must be a visible *gap* in the line — a
 * measurement nobody took — not a plunge to zero, which would be a measurement
 * of zero.
 */
export function seriesPath(
  buckets: readonly TimeBucket[],
  x: ScaleTime<number, number>,
  y: ScaleLinear<number, number>,
  value: (bucket: TimeBucket) => number | null,
): string | null {
  return line<TimeBucket>()
    .defined((bucket) => value(bucket) !== null)
    .x((bucket) => x(bucketMidMs(bucket)))
    .y((bucket) => y(value(bucket) ?? 0))(buckets);
}

/** The shaded band between two series, with the same null-gap rule as the line. */
export function bandPath(
  buckets: readonly TimeBucket[],
  x: ScaleTime<number, number>,
  y: ScaleLinear<number, number>,
  lower: (bucket: TimeBucket) => number | null,
  upper: (bucket: TimeBucket) => number | null,
): string | null {
  return area<TimeBucket>()
    .defined((bucket) => lower(bucket) !== null && upper(bucket) !== null)
    .x((bucket) => x(bucketMidMs(bucket)))
    .y0((bucket) => y(lower(bucket) ?? 0))
    .y1((bucket) => y(upper(bucket) ?? 0))(buckets);
}

/**
 * Which bucket a pointer at `fraction` (0–1 across the plot) is over. Pure and
 * exported so the nearest-bucket rule is testable without synthesising pointer
 * events against jsdom's zero-size layout boxes.
 */
export function nearestBucketIndex(fraction: number, count: number): number | null {
  if (count === 0 || Number.isNaN(fraction)) return null;
  if (fraction < 0 || fraction > 1) return null;
  return Math.min(count - 1, Math.floor(fraction * count));
}

/**
 * Module-level and locale-pinned, like everything in `lib/utils/format`: an
 * axis label formatted with the server's implicit locale and re-formatted with
 * the browser's is a hydration mismatch on every tick.
 */
const TICK_TIME = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const TICK_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** Two days is where clock-of-day ticks stop meaning anything and dates begin. */
const DATE_TICKS_ABOVE_MS = 48 * 60 * 60_000;

export function formatTimeTick(ms: number, spanMs: number): string {
  return spanMs > DATE_TICKS_ABOVE_MS ? TICK_DATE.format(ms) : TICK_TIME.format(ms);
}

/** A day-wide bucket is named by its date; anything narrower by its clock window. */
const DAY_BUCKET_MS = 20 * 60 * 60_000;

export function formatBucketWindow(bucket: TimeBucket): string {
  if (bucket.endMs - bucket.startMs >= DAY_BUCKET_MS) return TICK_DATE.format(bucket.startMs);
  return `${TICK_DATE.format(bucket.startMs)}, ${TICK_TIME.format(bucket.startMs)}–${TICK_TIME.format(bucket.endMs)}`;
}
