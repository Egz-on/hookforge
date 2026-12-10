import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { TimeBucket } from "@/lib/domain/time-buckets";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { DataTableFallback } from "./data-table-fallback";

/**
 * The accessible reading of every chart: a real captioned table with the
 * null-honesty the SVG encodes as gaps — "—" for a rate nobody earned and a
 * latency nobody measured, never 0.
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

const BUCKETS = [
  bucket(0, {
    success: 1200,
    deadLetter: 3,
    total: 1203,
    successRate: (1200 / 1203) * 100,
    p50LatencyMs: 143,
    p95LatencyMs: 9987,
  }),
  bucket(1),
];

describe("DataTableFallback", () => {
  it("reveals a captioned table of the buckets", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <DataTableFallback buckets={BUCKETS} caption="Delivery volume per bucket" />,
    );

    await user.click(screen.getByText("View as table"));

    expect(container.querySelector("caption")).toHaveTextContent("Delivery volume per bucket");
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("formats counts and latencies, and prints an em dash for nulls", () => {
    render(<DataTableFallback buckets={BUCKETS} caption="Delivery volume per bucket" />);

    // Grouped digits, so a thousand reads as one.
    expect(screen.getByText("1,200")).toBeInTheDocument();
    expect(screen.getByText("143ms")).toBeInTheDocument();
    expect(screen.getByText("99.8%")).toBeInTheDocument();

    // The empty bucket: no rate, no percentiles — three dashes, no zeros.
    expect(screen.getAllByText("—")).toHaveLength(3);
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <DataTableFallback buckets={BUCKETS} caption="Delivery volume per bucket" />,
    );
    // Open, so axe walks the table too.
    container.querySelector("details")!.open = true;

    await expectNoAxeViolations(container);
    restore();
  });
});
