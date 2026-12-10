import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RunOptions } from "axe-core";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { DateRangePicker, type DateRangeValue } from "./date-range-picker";

/**
 * The picker is checked in isolation and its popover portals to `<body>`, so
 * axe's `region` rule — "all page content should be contained by landmarks" —
 * reports the fragment itself. Page structure is asserted where it is decided,
 * in the shell and route tests that own the landmarks. `color-contrast` is
 * repeated because the helper's `rules` default is replaced wholesale, not
 * merged into.
 */
const ISOLATED_AXE: RunOptions = {
  rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
};

const NO_RANGE: DateRangeValue = { from: null, to: null };

function ControlledPicker({
  initial = NO_RANGE,
  onChange,
}: {
  initial?: DateRangeValue;
  onChange?: (next: DateRangeValue) => void;
}) {
  const [value, setValue] = useState<DateRangeValue>(initial);
  return (
    <DateRangePicker
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

describe("DateRangePicker", () => {
  it("labels the trigger 'All time' when there is nothing to show", () => {
    render(<ControlledPicker />);

    expect(screen.getByRole("button", { name: "All time" })).toBeInTheDocument();
  });

  it("seeds the drafts from the value on open, so editing starts from what is applied", async () => {
    const user = userEvent.setup();
    render(<ControlledPicker initial={{ from: "2026-07-01", to: "2026-07-21" }} />);

    // The trigger names the window it holds, pinned to local midnight — not the
    // previous day for anyone west of Greenwich.
    await user.click(screen.getByRole("button", { name: "Jul 1 – Jul 21" }));

    expect(screen.getByLabelText("From")).toHaveValue("2026-07-01");
    expect(screen.getByLabelText("To")).toHaveValue("2026-07-21");
  });

  it("emits bare dates on apply and closes — instant conversion is the codec's job", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledPicker onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "All time" }));

    // `type="date"` inputs answer to change events, not keystroke simulation —
    // the same jsdom limitation the time-range picker's test records.
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-07-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-07-21" } });
    await user.click(screen.getByRole("button", { name: "Apply range" }));

    expect(onChange).toHaveBeenCalledWith({ from: "2026-07-01", to: "2026-07-21" });
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Jul 1 – Jul 21" })).toBeInTheDocument();
  });

  it("allows an open-ended range — one bound is a filter, not half an error", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledPicker onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "All time" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-07-01" } });
    await user.click(screen.getByRole("button", { name: "Apply range" }));

    expect(onChange).toHaveBeenCalledWith({ from: "2026-07-01", to: null });
    expect(screen.getByRole("button", { name: "From Jul 1" })).toBeInTheDocument();
  });

  it("refuses an inverted range rather than emitting one that can only be empty", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledPicker onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "All time" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-07-21" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-07-01" } });

    expect(screen.getByRole("button", { name: "Apply range" })).toBeDisabled();
    expect(screen.getByText("Can't be before the start date.")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("allows a same-day range — from == to is a one-day window, not an inversion", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledPicker onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "All time" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-07-21" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-07-21" } });
    await user.click(screen.getByRole("button", { name: "Apply range" }));

    // The codec widens `to` to the *exclusive* next-day midnight, so this pair
    // means exactly the chosen day — a window the picker must not refuse.
    expect(onChange).toHaveBeenCalledWith({ from: "2026-07-21", to: "2026-07-21" });
  });

  it("refuses a two-digit-era year the URL codec would silently drop", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledPicker onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "All time" }));
    // A date input pads a typed "26" to "0026" — well-formed, but
    // `readAuditFilters` drops years 0001–0099, so an Apply here would write a
    // filter that vanished on the next URL read with no feedback at all.
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "0026-07-21" } });

    expect(screen.getByText("Use a four-digit year.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply range" })).toBeDisabled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("clears both bounds from inside the popover", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <ControlledPicker initial={{ from: "2026-07-01", to: "2026-07-21" }} onChange={onChange} />,
    );

    await user.click(screen.getByRole("button", { name: "Jul 1 – Jul 21" }));
    await user.click(screen.getByRole("button", { name: "Clear" }));

    expect(onChange).toHaveBeenCalledWith({ from: null, to: null });
    expect(screen.getByRole("button", { name: "All time" })).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const user = userEvent.setup();
    const { container } = render(<ControlledPicker />);

    await expectNoAxeViolations(container, ISOLATED_AXE);

    // The popover too — it portals outside `container`, so axe walks the body.
    await user.click(screen.getByRole("button", { name: "All time" }));
    await expectNoAxeViolations(document.body, ISOLATED_AXE);
    restore();
  });
});
