import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { TimeBucket } from "@/lib/domain/time-buckets";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { SuccessRateChart } from "./success-rate-chart";

/**
 * The rate line on its fixed 0–100 axis, with the same null-gap rule as the
 * latency chart: an hour in which nothing completed has no rate — not 0%.
 */

const HOUR = 60 * 60_000;
const START = Date.UTC(2026, 6, 21, 8);

function bucket(index: number, rate: number | null): TimeBucket {
  return {
    startMs: START + index * HOUR,
    endMs: START + (index + 1) * HOUR,
    success: rate === null ? 0 : Math.round(rate / 10),
    deadLetter: rate === null ? 0 : 10 - Math.round(rate / 10),
    total: rate === null ? 0 : 10,
    successRate: rate,
    p50LatencyMs: null,
    p95LatencyMs: null,
  };
}

const BUCKETS = [bucket(0, 100), bucket(1, 80), bucket(2, null), bucket(3, 90), bucket(4, 100)];

describe("SuccessRateChart", () => {
  it("breaks the line across an empty bucket and keeps a dot per measured one", () => {
    const { container } = render(<SuccessRateChart buckets={BUCKETS} ariaLabel="Success rate" />);

    const series = container.querySelector("path.stroke-success");
    expect(series).not.toBeNull();
    expect(series!.getAttribute("d")!.match(/M/g)).toHaveLength(2);
    expect(container.querySelectorAll("circle")).toHaveLength(4);
  });

  it("labels the axis in percent on a fixed scale", () => {
    const { container } = render(<SuccessRateChart buckets={BUCKETS} ariaLabel="Success rate" />);

    expect(screen.getByRole("img", { name: "Success rate" })).toBeInTheDocument();
    // The 100% tick exists even though the data never leaves 80–100: the axis
    // is pinned, not fitted.
    expect(container.textContent).toContain("100%");
    expect(container.textContent).toContain("0%");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<SuccessRateChart buckets={BUCKETS} ariaLabel="Success rate" />);

    await expectNoAxeViolations(container);
    restore();
  });
});
