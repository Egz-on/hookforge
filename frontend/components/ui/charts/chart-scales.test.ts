import { describe, expect, it } from "vitest";

import type { TimeBucket } from "@/lib/domain/time-buckets";

import {
  bandPath,
  bucketMidMs,
  countScale,
  formatBucketWindow,
  formatTimeTick,
  latencyScale,
  nearestBucketIndex,
  plotArea,
  rateScale,
  seriesPath,
  timeScale,
} from "./chart-scales";

/**
 * The shared chart maths, asserted where the charts' own tests would be
 * indirect: the null-gap rule on the path builders, the pointer→bucket rule,
 * and the degenerate domains that must not collapse the axes.
 */

const HOUR = 60 * 60_000;
const START = Date.UTC(2026, 6, 21, 8);

function bucket(index: number, overrides: Partial<TimeBucket> = {}): TimeBucket {
  return {
    startMs: START + index * HOUR,
    endMs: START + (index + 1) * HOUR,
    success: 0,
    deadLetter: 0,
    total: 0,
    successRate: null,
    p50LatencyMs: null,
    p95LatencyMs: null,
    ...overrides,
  };
}

const LATENCIES = [
  bucket(0, { p50LatencyMs: 100, p95LatencyMs: 300 }),
  bucket(1, { p50LatencyMs: 120, p95LatencyMs: 400 }),
  bucket(2),
  bucket(3, { p50LatencyMs: 90, p95LatencyMs: 200 }),
  bucket(4, { p50LatencyMs: 80, p95LatencyMs: 150 }),
];

describe("chart-scales", () => {
  it("maps the bucket lattice's ends onto the plot's ends", () => {
    const x = timeScale(LATENCIES, 580);

    expect(x(START)).toBe(0);
    expect(x(START + 5 * HOUR)).toBe(580);
  });

  it("keeps an all-zero window from collapsing the count axis", () => {
    const y = countScale([bucket(0), bucket(1)], 100);

    // A [0, 0] domain would put every gridline and every bar on one pixel.
    expect(y.domain()[1]).toBeGreaterThan(0);
    expect(y(0)).toBe(100);
  });

  it("fits the latency axis to the tallest p95", () => {
    const y = latencyScale(LATENCIES, 100);

    expect(y.domain()[1]).toBeGreaterThanOrEqual(400);
  });

  it("pins the rate axis at 0–100 regardless of the data", () => {
    const y = rateScale(100);

    expect(y.domain()).toEqual([0, 100]);
  });

  /**
   * The null-gap rule: an undefined bucket must split the path into separate
   * segments (two `M` commands), never bridge or dive to zero.
   */
  it("breaks the line into segments across a null bucket", () => {
    const x = timeScale(LATENCIES, 580);
    const y = latencyScale(LATENCIES, 148);

    const path = seriesPath(LATENCIES, x, y, (b) => b.p50LatencyMs);

    expect(path).not.toBeNull();
    expect(path!.match(/M/g)).toHaveLength(2);
  });

  it("breaks the band across a null bucket too", () => {
    const x = timeScale(LATENCIES, 580);
    const y = latencyScale(LATENCIES, 148);

    const path = bandPath(
      LATENCIES,
      x,
      y,
      (b) => b.p50LatencyMs,
      (b) => b.p95LatencyMs,
    );

    expect(path).not.toBeNull();
    expect(path!.match(/M/g)).toHaveLength(2);
  });

  it("anchors a point to the middle of its bucket", () => {
    expect(bucketMidMs(bucket(0))).toBe(START + HOUR / 2);
  });

  describe("nearestBucketIndex", () => {
    it("splits the plot evenly across the buckets", () => {
      expect(nearestBucketIndex(0, 4)).toBe(0);
      expect(nearestBucketIndex(0.49, 4)).toBe(1);
      expect(nearestBucketIndex(0.99, 4)).toBe(3);
      // The right edge belongs to the last bucket, not to a phantom fifth.
      expect(nearestBucketIndex(1, 4)).toBe(3);
    });

    it("answers null outside the plot and for a plot with nothing in it", () => {
      expect(nearestBucketIndex(-0.01, 4)).toBeNull();
      expect(nearestBucketIndex(1.01, 4)).toBeNull();
      expect(nearestBucketIndex(0.5, 0)).toBeNull();
      expect(nearestBucketIndex(Number.NaN, 4)).toBeNull();
    });
  });

  describe("tick formatting", () => {
    it("labels a short span with clock times and a long one with dates", () => {
      // Exact strings depend on the machine's zone; the *shape* is the contract.
      expect(formatTimeTick(START, 24 * HOUR)).toMatch(/^\d{2}:\d{2}$/);
      expect(formatTimeTick(START, 7 * 24 * HOUR)).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);
    });

    it("names an hour bucket by its clock window and a day bucket by its date", () => {
      expect(formatBucketWindow(bucket(0))).toMatch(/\d{2}:\d{2}–\d{2}:\d{2}$/);

      const day = bucket(0, { endMs: START + 24 * HOUR });
      expect(formatBucketWindow(day)).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);
    });
  });

  it("reserves the axis margins out of the drawing area", () => {
    const plot = plotArea(200);

    expect(plot.width).toBeLessThan(plot.viewWidth);
    expect(plot.height).toBeLessThan(plot.viewHeight);
    expect(plot.left + plot.width).toBeLessThanOrEqual(plot.viewWidth);
  });
});
