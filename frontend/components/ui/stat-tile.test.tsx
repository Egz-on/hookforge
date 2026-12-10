import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { StatTile, StatTileRow, type StatTileStatus } from "./stat-tile";

/**
 * A tile is a labelled number, and the tests guard the parts that make it one:
 * the value column stays tabular so tiles line up, the status bar is
 * decoration (hidden, and optional), and "—" is a legitimate value because the
 * null case belongs to the caller.
 */

const STATUS_BAR_CLASS: Record<StatTileStatus, string> = {
  success: "bg-success",
  retrying: "bg-retrying",
  // The same red the pill gives `dead_letter` — terminal is terminal.
  dead_letter: "bg-failed",
};

const STATUSES = Object.keys(STATUS_BAR_CLASS) as StatTileStatus[];

describe("StatTile", () => {
  it("renders the label above a tabular value", () => {
    render(<StatTile label="Success rate" value="99.2%" />);

    expect(screen.getByText("Success rate")).toBeInTheDocument();

    const value = screen.getByText("99.2%");
    expect(value).toHaveClass("tabular-nums");
    expect(value).toHaveClass("font-mono");
  });

  it("renders the hint beside the value only when given one", () => {
    const { rerender } = render(
      <StatTile label="p95 latency" value="812ms" hint="server-computed" />,
    );
    expect(screen.getByText("server-computed")).toBeInTheDocument();

    rerender(<StatTile label="p95 latency" value="812ms" />);
    expect(screen.queryByText("server-computed")).not.toBeInTheDocument();
  });

  it.each(STATUSES)("paints the %s status bar as hidden decoration", (status) => {
    const { container } = render(<StatTile label="Tile" value="1" status={status} />);

    const bar = container.querySelector("[aria-hidden='true']");
    expect(bar).not.toBeNull();
    expect(bar).toHaveClass(STATUS_BAR_CLASS[status]);
  });

  it("renders no bar at all without a status — neutral is the default, not an error", () => {
    const { container } = render(<StatTile label="Tile" value="1" />);

    expect(container.querySelector("[aria-hidden='true']")).toBeNull();
  });

  it("accepts an em dash as a value — no data is a state, not a zero", () => {
    render(<StatTile label="p95 latency" value="—" />);

    expect(screen.getByText("—")).toHaveClass("tabular-nums");
  });

  it("lays tiles out on the shared shelf", () => {
    const { container } = render(
      <StatTileRow>
        <StatTile label="One" value="1" />
        <StatTile label="Two" value="2" />
      </StatTileRow>,
    );

    expect(container.firstElementChild).toHaveClass("grid");
    expect(screen.getByText("One")).toBeInTheDocument();
    expect(screen.getByText("Two")).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <StatTileRow>
        <StatTile label="Success rate" value="99.2%" status="success" />
        <StatTile label="Dead-letter (24h)" value="3" status="dead_letter" />
        <StatTile label="p95 latency" value="—" hint="server-computed" />
        <StatTile label="In retry" value="2" status="retrying" />
      </StatTileRow>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
