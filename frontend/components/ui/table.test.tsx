import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  type TableDensity,
} from "./table";

const DENSITIES: TableDensity[] = ["comfortable", "dense"];

function Header() {
  return (
    <TableHead>
      <TableRow>
        <TableHeaderCell>Event</TableHeaderCell>
        <TableHeaderCell numeric>Attempts</TableHeaderCell>
      </TableRow>
    </TableHead>
  );
}

function Deliveries({ rows = 1, empty }: { rows?: number; empty?: string }) {
  return (
    <Table caption="Recent deliveries">
      <Header />
      <TableBody columnCount={2} empty={empty}>
        {Array.from({ length: rows }, (_, index) => (
          <TableRow key={index}>
            <TableCell>invoice.paid</TableCell>
            <TableCell numeric>{index + 1}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

describe("Table", () => {
  it("names the table with a real caption element", () => {
    render(<Deliveries />);

    const table = screen.getByRole("table", { name: "Recent deliveries" });
    expect(table.querySelector("caption")).toHaveTextContent("Recent deliveries");
  });

  it("hides the caption visually by default and shows it on request", () => {
    const { rerender } = render(<Deliveries />);
    expect(screen.getByText("Recent deliveries")).toHaveClass("sr-only");

    rerender(
      <Table caption="Recent deliveries" captionVisible>
        <Header />
        <TableBody columnCount={2} />
      </Table>,
    );
    expect(screen.getByText("Recent deliveries")).not.toHaveClass("sr-only");
  });

  it("scopes every header cell to its column", () => {
    render(<Deliveries />);

    const headers = screen.getAllByRole("columnheader");
    expect(headers).toHaveLength(2);
    for (const header of headers) expect(header).toHaveAttribute("scope", "col");
  });

  it("honours an explicit scope for row headers", () => {
    render(
      <Table caption="Totals">
        <TableBody columnCount={2}>
          <TableRow>
            <TableHeaderCell scope="row">Total</TableHeaderCell>
            <TableCell numeric>12</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );

    expect(screen.getByRole("rowheader", { name: "Total" })).toHaveAttribute("scope", "row");
  });

  it("renders numeric cells with tabular figures", () => {
    render(<Deliveries />);
    expect(screen.getByRole("cell", { name: "1" })).toHaveClass("tabular-nums");
  });

  it.each(DENSITIES)("exposes the %s density on the table element", (density) => {
    render(
      <Table caption="Recent deliveries" density={density}>
        <TableBody columnCount={2} />
      </Table>,
    );

    expect(screen.getByRole("table")).toHaveAttribute("data-density", density);
  });

  it("swaps the rows for the empty slot when there are none", () => {
    render(<Deliveries rows={0} empty="No deliveries yet." />);

    expect(screen.getByText("No deliveries yet.")).toBeInTheDocument();
    expect(screen.queryByText("invoice.paid")).not.toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "No deliveries yet." })).toHaveAttribute(
      "colspan",
      "2",
    );
  });

  it("keeps the header while the body is empty, so the shape stays legible", () => {
    render(<Deliveries rows={0} empty="No deliveries yet." />);
    expect(screen.getAllByRole("columnheader")).toHaveLength(2);
  });

  it("renders the rows once there are any", () => {
    render(<Deliveries rows={3} empty="No deliveries yet." />);

    expect(screen.queryByText("No deliveries yet.")).not.toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(4);
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        <Deliveries rows={2} />
        <Deliveries rows={0} empty="No deliveries yet." />
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
