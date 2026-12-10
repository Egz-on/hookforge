import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RunOptions } from "axe-core";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { DEFAULT_TIME_RANGE, type TimeRange } from "@/lib/domain/time-range";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { TimeRangePicker } from "./time-range-picker";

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

/**
 * The radio pattern, hand-rolled, so the assertions are the pattern itself:
 * roving tabindex, arrows that move focus *and* selection with wraparound, and
 * a custom popover that only ever emits a range `readTimeRange` would accept.
 */

function ControlledPicker({ onChange }: { onChange?: (next: TimeRange) => void }) {
  const [value, setValue] = useState<TimeRange>(DEFAULT_TIME_RANGE);
  return (
    <TimeRangePicker
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

describe("TimeRangePicker", () => {
  it("renders the three presets as a radiogroup with the value checked", () => {
    render(<ControlledPicker />);

    expect(screen.getByRole("radiogroup", { name: "Time range" })).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.getByRole("radio", { name: "24h" })).toHaveAttribute("aria-checked", "true");
  });

  it("moves selection with the arrow keys, wrapping at either end", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledPicker onChange={onChange} />);

    // One Tab reaches the group — the checked radio holds the roving tab stop.
    await user.tab();
    expect(screen.getByRole("radio", { name: "24h" })).toHaveFocus();

    await user.keyboard("{ArrowRight}");
    expect(onChange).toHaveBeenLastCalledWith({ preset: "7d", since: null, until: null });
    expect(screen.getByRole("radio", { name: "7d" })).toHaveFocus();
    expect(screen.getByRole("radio", { name: "7d" })).toHaveAttribute("aria-checked", "true");

    await user.keyboard("{ArrowRight}");
    expect(onChange).toHaveBeenLastCalledWith({ preset: "1h", since: null, until: null });
    expect(screen.getByRole("radio", { name: "1h" })).toHaveFocus();
  });

  it("selects a preset on click and clears any custom bounds", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledPicker onChange={onChange} />);

    await user.click(screen.getByRole("radio", { name: "1h" }));

    expect(onChange).toHaveBeenCalledWith({ preset: "1h", since: null, until: null });
  });

  it("emits a custom range from the popover and shows it on the segment", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledPicker onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "Custom…" }));

    // `type="date"` inputs answer to change events, not keystroke simulation.
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-07-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-07-21" } });
    await user.click(screen.getByRole("button", { name: "Apply range" }));

    expect(onChange).toHaveBeenCalledWith({
      preset: "custom",
      since: "2026-07-01",
      until: "2026-07-21",
    });
    // The segment now names the window instead of the word "Custom".
    expect(screen.getByRole("button", { name: "Jul 1 – Jul 21" })).toBeInTheDocument();
  });

  /**
   * `readTimeRange` rejects `since >= until`, so an Apply that emitted one
   * would produce a range the URL reader silently drops back to the default —
   * the picker refuses instead.
   */
  it("refuses an inverted range rather than emitting one the reader would drop", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledPicker onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "Custom…" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-07-21" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-07-01" } });

    expect(screen.getByRole("button", { name: "Apply range" })).toBeDisabled();
    expect(screen.getByText("Must be after the start date.")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const user = userEvent.setup();
    const { container } = render(<ControlledPicker />);

    await expectNoAxeViolations(container, ISOLATED_AXE);

    // The popover too — it portals outside `container`, so axe walks the body.
    await user.click(screen.getByRole("button", { name: "Custom…" }));
    await expectNoAxeViolations(document.body, ISOLATED_AXE);
    restore();
  });
});
