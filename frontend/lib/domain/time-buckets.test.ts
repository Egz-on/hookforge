import { describe, expect, it } from "vitest";

import { bucketWidthMs, bucketize, percentile } from "./time-buckets";
import type { Delivery } from "./types";

const SINCE = Date.parse("2026-07-21T00:00:00.000Z");
const HOUR = 60 * 60_000;
const UNTIL = SINCE + 4 * HOUR;

let sequence = 0;

function completed(
  state: "success" | "dead_letter",
  completedAt: string,
  latencyMs: number | null = 100,
): Delivery {
  sequence += 1;
  return {
    id: `d-${sequence}`,
    endpointId: "e-1",
    messageId: `m-${sequence}`,
    state,
    attemptCount: 1,
    lastHttpStatus: state === "success" ? 200 : 500,
    lastLatencyMs: latencyMs,
    nextRetryAt: null,
    completedAt: new Date(completedAt),
  };
}

function queued(): Delivery {
  sequence += 1;
  return {
    id: `d-${sequence}`,
    endpointId: "e-1",
    messageId: `m-${sequence}`,
    state: "pending",
    attemptCount: 0,
    lastHttpStatus: null,
    lastLatencyMs: null,
    nextRetryAt: null,
    completedAt: null,
  };
}

describe("bucketize", () => {
  it("builds a complete lattice — an empty hour is a zero bar, not a gap", () => {
    const buckets = bucketize([], SINCE, UNTIL, HOUR);

    expect(buckets).toHaveLength(4);
    expect(buckets.map((bucket) => bucket.startMs)).toEqual([
      SINCE,
      SINCE + HOUR,
      SINCE + 2 * HOUR,
      SINCE + 3 * HOUR,
    ]);
    expect(buckets.every((bucket) => bucket.total === 0)).toBe(true);
    // An empty bucket has no rate — 0% would claim every delivery failed.
    expect(buckets.every((bucket) => bucket.successRate === null)).toBe(true);
  });

  it("counts outcomes into the bucket their completion falls in", () => {
    const buckets = bucketize(
      [
        completed("success", "2026-07-21T00:10:00.000Z"),
        completed("success", "2026-07-21T00:50:00.000Z"),
        completed("dead_letter", "2026-07-21T02:30:00.000Z"),
        completed("success", "2026-07-21T02:45:00.000Z"),
      ],
      SINCE,
      UNTIL,
      HOUR,
    );

    expect(buckets[0]).toMatchObject({ success: 2, deadLetter: 0, total: 2, successRate: 100 });
    expect(buckets[1]).toMatchObject({ total: 0 });
    expect(buckets[2]).toMatchObject({ success: 1, deadLetter: 1, total: 2, successRate: 50 });
  });

  it("drops rows outside the window and rows that have not completed", () => {
    const buckets = bucketize(
      [
        queued(),
        completed("success", "2026-07-20T23:59:59.000Z"),
        completed("success", "2026-07-21T04:00:00.000Z"), // exclusive upper bound
      ],
      SINCE,
      UNTIL,
      HOUR,
    );

    expect(buckets.every((bucket) => bucket.total === 0)).toBe(true);
  });

  it("ranks latency per bucket from the measured outcomes only", () => {
    const buckets = bucketize(
      [
        completed("success", "2026-07-21T01:05:00.000Z", 100),
        completed("success", "2026-07-21T01:15:00.000Z", 300),
        completed("dead_letter", "2026-07-21T01:25:00.000Z", 900),
        completed("success", "2026-07-21T01:35:00.000Z", null), // unmeasured
      ],
      SINCE,
      UNTIL,
      HOUR,
    );

    expect(buckets[1]).toMatchObject({ p50LatencyMs: 300, p95LatencyMs: 900 });
    expect(buckets[0]).toMatchObject({ p50LatencyMs: null, p95LatencyMs: null });
  });

  it("answers an empty lattice for an inverted or zero-width window", () => {
    expect(bucketize([], UNTIL, SINCE, HOUR)).toEqual([]);
    expect(bucketize([], SINCE, SINCE, HOUR)).toEqual([]);
  });

  it("clamps the final bucket's end to the window's own edge", () => {
    const buckets = bucketize([], SINCE, SINCE + 2.5 * HOUR, HOUR);

    expect(buckets).toHaveLength(3);
    expect(buckets.at(-1)?.endMs).toBe(SINCE + 2.5 * HOUR);
  });
});

describe("percentile", () => {
  it("is nearest-rank: the p95 of a small sample is its maximum", () => {
    expect(percentile([100, 200, 300], 0.95)).toBe(300);
    expect(percentile([100, 200, 300], 0.5)).toBe(200);
  });

  it("answers null for an empty sample — no data is not zero", () => {
    expect(percentile([], 0.5)).toBeNull();
  });

  it("does not mutate the sample it ranks", () => {
    const sample = [300, 100, 200];
    percentile(sample, 0.5);
    expect(sample).toEqual([300, 100, 200]);
  });
});

describe("bucketWidthMs", () => {
  it("picks a width that keeps the axis readable per preset span", () => {
    expect(bucketWidthMs(HOUR)).toBe(5 * 60_000); // 1h → 12 buckets
    expect(bucketWidthMs(24 * HOUR)).toBe(HOUR); // 24h → 24 buckets
    expect(bucketWidthMs(7 * 24 * HOUR)).toBe(6 * HOUR); // 7d → 28 buckets
    expect(bucketWidthMs(30 * 24 * HOUR)).toBe(24 * HOUR); // a long custom range → days
  });
});
