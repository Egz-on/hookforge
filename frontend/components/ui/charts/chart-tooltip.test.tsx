import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { plotArea } from "./chart-scales";
import { ChartTooltip } from "./chart-tooltip";

/**
 * The readout surface alone — the pointer→bucket rule lives in
 * `nearestBucketIndex` (see `chart-scales.test.ts`) and the wiring is proved
 * through `volume-bars.test.tsx`, so what is asserted here is the contract the
 * charts rely on: hidden from AT, values in tabular figures, clamped inside
 * the wrapper.
 */

const PLOT = plotArea(200);

const ROWS = [
  { name: "Delivered", value: "12", swatchClassName: "bg-success" },
  { name: "Dead-lettered", value: "3", swatchClassName: "bg-failed" },
];

describe("ChartTooltip", () => {
  it("is hidden from assistive technology — the table fallback is the record", () => {
    const { container } = render(
      <ChartTooltip x={320} plot={PLOT} label="Jul 21, 08:00–09:00" rows={ROWS} />,
    );

    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });

  it("prints the window and one named value per row", () => {
    const { container } = render(
      <ChartTooltip x={320} plot={PLOT} label="Jul 21, 08:00–09:00" rows={ROWS} />,
    );

    expect(container.textContent).toContain("Jul 21, 08:00–09:00");
    expect(container.textContent).toContain("Delivered");
    expect(container.querySelectorAll("dd.tabular-nums")).toHaveLength(2);
  });

  it("clamps its anchor away from either edge instead of clipping", () => {
    const { container: left } = render(<ChartTooltip x={0} plot={PLOT} label="…" rows={ROWS} />);
    const { container: right } = render(
      <ChartTooltip x={PLOT.viewWidth} plot={PLOT} label="…" rows={ROWS} />,
    );

    expect((left.firstElementChild as HTMLElement).style.left).toBe("12%");
    expect((right.firstElementChild as HTMLElement).style.left).toBe("88%");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <ChartTooltip x={320} plot={PLOT} label="Jul 21, 08:00–09:00" rows={ROWS} />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
