import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { RoleSelect } from "./role-select";

const LABEL = "Change role for member 3d9a5c17";

describe("RoleSelect", () => {
  it("offers exactly the assignable roles — owner is never on the menu", () => {
    render(<RoleSelect value="member" label={LABEL} onChange={vi.fn()} />);

    const options = screen.getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual(["Admin", "Member", "Viewer"]);
    expect(screen.queryByRole("option", { name: "Owner" })).not.toBeInTheDocument();
  });

  it("answers to the accessible name the caller gave it", () => {
    render(<RoleSelect value="viewer" label={LABEL} onChange={vi.fn()} />);

    expect(screen.getByRole("combobox", { name: LABEL })).toHaveValue("viewer");
  });

  it("hands the chosen role to the caller as a WorkspaceRole", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<RoleSelect value="member" label={LABEL} onChange={onChange} />);

    await user.selectOptions(screen.getByRole("combobox", { name: LABEL }), "admin");

    expect(onChange).toHaveBeenCalledWith("admin");
  });

  it("does nothing while disabled — the row's in-flight state", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<RoleSelect value="member" label={LABEL} onChange={onChange} disabled />);

    const select = screen.getByRole("combobox", { name: LABEL });
    expect(select).toBeDisabled();
    await user.selectOptions(select, "admin").catch(() => undefined);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<RoleSelect value="member" label={LABEL} onChange={vi.fn()} />);
    await expectNoAxeViolations(container);
    restore();
  });
});
