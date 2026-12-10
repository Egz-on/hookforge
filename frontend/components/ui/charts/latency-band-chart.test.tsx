import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { TimeBucket } from "@/lib/domain/time-buckets";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { LatencyBandChart } from "./latency-band-chart";

/**
 * The percentile band and its null-gap rule: an unmeasured bucket must split
 * the line and the band into separate segments — never a bridge, never a dive
 * to zero — and every measured bucket keeps a dot even when it has no segment.
 */

const HOUR = 60 * 60_000;
const START = Date.UTC(2026, 6, 21, 8);

function bucket(index: number, p50: number | null, p95: number | null): TimeBucket {
  return {
    startMs: START + index * HOUR,
    endMs: START + (index + 1) * HOUR,
    success: p50 === null ? 0 : 1,
    deadLetter: 0,
    total: p50 === null ? 0 : 1,
    successRate: p50 === null ? null : 100,
    p50LatencyMs: p50,
    p95LatencyMs: p95,
  };
}

const BUCKETS = [
  bucket(0, 100, 300),
  bucket(1, 120, 400),
  bucket(2, null, null),
  bucket(3, 90, 200),
  bucket(4, 80, 150),
];

describe("LatencyBandChart", () => {
  it("breaks the median line and the band across an unmeasured bucket", () => {
    const { container } = render(<LatencyBandChart buckets={BUCKETS} ariaLabel="Latency" />);

    const median = container.querySelector("path.stroke-accent-text");
    expect(median).not.toBeNull();
    expect(median!.getAttribute("d")!.match(/M/g)).toHaveLength(2);

    const band = container.querySelector('path[class*="color-mix"]');
    expect(band).not.toBeNull();
    expect(band!.getAttribute("d")!.match(/M/g)).toHaveLength(2);
  });

  it("keeps a dot on every measured bucket", () => {
    const { container } = render(<LatencyBandChart buckets={BUCKETS} ariaLabel="Latency" />);

    expect(container.querySelectorAll("circle")).toHaveLength(4);
  });

  it("is one labelled image and formats the axis in latency units", () => {
    const { container } = render(<LatencyBandChart buckets={BUCKETS} ariaLabel="Latency" />);

    expect(screen.getByRole("img", { name: "Latency" })).toBeInTheDocument();
    expect(container.textContent).toContain("ms");
    expect(container.querySelector("text.tabular-nums")).not.toBeNull();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<LatencyBandChart buckets={BUCKETS} ariaLabel="Latency" />);

    await expectNoAxeViolations(container);
    restore();
  });
});
