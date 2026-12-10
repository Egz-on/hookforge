import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { TimeBucket } from "@/lib/domain/time-buckets";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { ChartLegend } from "./chart-legend";
import { DataTableFallback } from "./data-table-fallback";
import { VolumeBars } from "./volume-bars";

/**
 * The stacked bars: one rect per non-empty segment, an empty bucket drawing
 * nothing at all, and the pointer readout naming both series in words.
 */

const HOUR = 60 * 60_000;
const START = Date.UTC(2026, 6, 21, 8);

function bucket(index: number, success: number, deadLetter: number): TimeBucket {
  const total = success + deadLetter;
  return {
    startMs: START + index * HOUR,
    endMs: START + (index + 1) * HOUR,
    success,
    deadLetter,
    total,
    successRate: total === 0 ? null : (success / total) * 100,
    p50LatencyMs: null,
    p95LatencyMs: null,
  };
}

const BUCKETS = [bucket(0, 3, 1), bucket(1, 0, 0), bucket(2, 0, 2)];

describe("VolumeBars", () => {
  it("draws one rect per non-empty segment and none for an empty bucket", () => {
    const { container } = render(<VolumeBars buckets={BUCKETS} ariaLabel="Delivery volume" />);

    expect(container.querySelectorAll("rect.fill-success")).toHaveLength(1);
    expect(container.querySelectorAll("rect.fill-failed")).toHaveLength(2);
    expect(container.querySelectorAll("rect")).toHaveLength(3);
  });

  it("is one labelled image, with tabular-nums on the axis text", () => {
    const { container } = render(<VolumeBars buckets={BUCKETS} ariaLabel="Delivery volume" />);

    expect(screen.getByRole("img", { name: "Delivery volume" })).toBeInTheDocument();
    expect(container.querySelector("text.tabular-nums")).not.toBeNull();
  });

  /**
   * The tooltip is pointer-only and hidden from AT — the words are what
   * matter, so both series are named per bucket, not colour-coded alone.
   */
  it("shows a nearest-bucket readout on pointer move and clears it on leave", () => {
    const { container } = render(<VolumeBars buckets={BUCKETS} ariaLabel="Delivery volume" />);
    const svg = container.querySelector("svg")!;

    // jsdom has no layout, so the box the pointer maths divides by is stubbed.
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 640,
      height: 200,
      right: 640,
      bottom: 200,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    fireEvent.pointerMove(svg, { clientX: 320, clientY: 80 });

    expect(screen.getByText("Delivered")).toBeInTheDocument();
    expect(screen.getByText("Dead-lettered")).toBeInTheDocument();

    fireEvent.pointerLeave(svg);
    expect(screen.queryByText("Delivered")).not.toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <div>
        <ChartLegend
          items={[
            { label: "Delivered", swatchClassName: "bg-success" },
            { label: "Dead-lettered", swatchClassName: "bg-failed" },
          ]}
        />
        <VolumeBars buckets={BUCKETS} ariaLabel="Delivery volume" />
        <DataTableFallback buckets={BUCKETS} caption="Delivery volume per bucket" />
      </div>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
