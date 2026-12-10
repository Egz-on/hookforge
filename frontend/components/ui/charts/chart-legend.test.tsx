import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { ChartLegend } from "./chart-legend";

/**
 * The legend as the non-colour half of series identity: real words in a real
 * list, reachable by keyboard.
 */

const ITEMS = [
  { label: "Delivered", swatchClassName: "bg-success" },
  { label: "Dead-lettered", swatchClassName: "bg-failed" },
];

describe("ChartLegend", () => {
  it("renders every series as a named list item", () => {
    render(<ChartLegend items={ITEMS} />);

    const list = screen.getByRole("list", { name: "Chart legend" });
    expect(list).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("Delivered")).toBeInTheDocument();
    expect(screen.getByText("Dead-lettered")).toBeInTheDocument();
  });

  it("is focusable, so the words are reachable without a pointer", () => {
    render(<ChartLegend items={ITEMS} />);

    expect(screen.getByRole("list", { name: "Chart legend" })).toHaveAttribute("tabindex", "0");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<ChartLegend items={ITEMS} />);

    await expectNoAxeViolations(container);
    restore();
  });
});
