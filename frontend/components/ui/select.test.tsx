import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { Select } from "./select";

function Fixture(props: Record<string, unknown> = {}) {
  return (
    <>
      <label htmlFor="status">Status</label>
      <Select id="status" defaultValue="" {...props}>
        <option value="">Any status</option>
        <option value="pending">Pending</option>
        <option value="success">Success</option>
      </Select>
    </>
  );
}

describe("Select", () => {
  /**
   * A native `<select>`, which is the decision the component exists to record:
   * it is keyboard- and screen-reader-complete for free and renders as the OS
   * picker on a phone. A custom listbox would buy a styled option list and pay
   * for it with roving focus, typeahead and a popover layer.
   */
  it("is the platform control, so the options are in the accessibility tree", () => {
    render(<Fixture />);

    expect(screen.getByRole("combobox", { name: "Status" }).tagName).toBe("SELECT");
    expect(screen.getAllByRole("option")).toHaveLength(3);
  });

  it("reports a change with the option's value", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Fixture onChange={onChange} />);

    await user.selectOptions(screen.getByRole("combobox"), "success");

    expect(onChange).toHaveBeenCalled();
    expect(screen.getByRole("combobox")).toHaveValue("success");
  });

  it("is operable from the keyboard alone", async () => {
    const user = userEvent.setup();
    render(<Fixture />);

    await user.tab();
    expect(screen.getByRole("combobox")).toHaveFocus();
  });

  /** Styled off `aria-invalid`, so the border and the announcement cannot drift. */
  it("announces invalid as well as looking it", () => {
    render(<Fixture invalid />);

    expect(screen.getByRole("combobox")).toHaveAttribute("aria-invalid", "true");
  });

  it("lets a directly-set aria-invalid win over the alias", () => {
    render(<Fixture invalid aria-invalid={false} />);

    expect(screen.getByRole("combobox")).toHaveAttribute("aria-invalid", "false");
  });

  it("blocks interaction when disabled", () => {
    render(<Fixture disabled />);

    expect(screen.getByRole("combobox")).toBeDisabled();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<Fixture />);

    await expectNoAxeViolations(container);
    restore();
  });
});
