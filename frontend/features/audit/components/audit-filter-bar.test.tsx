import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RunOptions } from "axe-core";
import { describe, expect, it, vi } from "vitest";

import { NO_AUDIT_FILTERS, type AuditFilters } from "@/lib/domain/audit-filters";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { AuditFilterBar } from "./audit-filter-bar";

/**
 * Checked in isolation, so axe's `region` rule reports the fragment itself (the
 * bar *is* a `search` landmark, but its date popover portals to `<body>`).
 * `color-contrast` is repeated because the helper's `rules` default is replaced
 * wholesale, not merged into.
 */
const ISOLATED_AXE: RunOptions = {
  rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
};

const FILTERED: AuditFilters = {
  action: "member.role_changed",
  resourceType: "workspace_member",
  from: "2026-07-01",
  to: "2026-07-21",
};

describe("AuditFilterBar", () => {
  it("offers exactly the backend's action vocabulary under human labels", () => {
    render(<AuditFilterBar value={NO_AUDIT_FILTERS} onChange={vi.fn()} />);

    const options = screen
      .getAllByRole("option")
      .filter((option) => option.closest("select") === screen.getByLabelText("Action"));

    expect(options.map((option) => option.textContent)).toEqual([
      "All actions",
      "Invitation created",
      "Invitation accepted",
      "Invitation revoked",
      "Member role changed",
      "Member removed",
    ]);
  });

  it("emits a complete filters object with the chosen action", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<AuditFilterBar value={NO_AUDIT_FILTERS} onChange={onChange} />);

    await user.selectOptions(screen.getByLabelText("Action"), "invitation.created");

    expect(onChange).toHaveBeenCalledWith({ ...NO_AUDIT_FILTERS, action: "invitation.created" });
  });

  /**
   * The one place the friendly word and the wire word must part ways: the
   * option reads "Member", the value stays the backend's `workspace_member` —
   * the reader drops anything outside the verbatim vocabulary.
   */
  it("labels the resource 'Member' while emitting the value 'workspace_member'", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<AuditFilterBar value={NO_AUDIT_FILTERS} onChange={onChange} />);

    await user.selectOptions(
      screen.getByLabelText("Resource"),
      screen.getByRole("option", { name: "Member" }),
    );

    expect(onChange).toHaveBeenCalledWith({
      ...NO_AUDIT_FILTERS,
      resourceType: "workspace_member",
    });
  });

  it("routes the date popover's bounds into the filters", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<AuditFilterBar value={NO_AUDIT_FILTERS} onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "All time" }));
    // `type="date"` inputs answer to change events, not keystroke simulation.
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-07-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-07-21" } });
    await user.click(screen.getByRole("button", { name: "Apply range" }));

    expect(onChange).toHaveBeenCalledWith({
      ...NO_AUDIT_FILTERS,
      from: "2026-07-01",
      to: "2026-07-21",
    });
  });

  it("offers Clear only when there is something to clear, and clears everything", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<AuditFilterBar value={NO_AUDIT_FILTERS} onChange={onChange} />);

    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();

    rerender(<AuditFilterBar value={FILTERED} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(onChange).toHaveBeenCalledWith(NO_AUDIT_FILTERS);
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<AuditFilterBar value={FILTERED} onChange={vi.fn()} />);

    await expectNoAxeViolations(container, ISOLATED_AXE);
    restore();
  });
});
