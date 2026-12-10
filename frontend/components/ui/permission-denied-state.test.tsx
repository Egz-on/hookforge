import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { PermissionDeniedState } from "./permission-denied-state";

describe("PermissionDeniedState", () => {
  it("explains the denial and points at the fix by default", () => {
    render(<PermissionDeniedState />);

    expect(screen.getByText("You don't have access to this")).toBeInTheDocument();
    expect(screen.getByText(/ask a workspace admin/i)).toBeInTheDocument();
  });

  it("lets a screen name the specific capability", () => {
    render(
      <PermissionDeniedState
        title="Audit log is admin-only"
        hint="Viewing the audit trail requires the admin role."
      />,
    );

    expect(screen.getByText("Audit log is admin-only")).toBeInTheDocument();
    expect(
      screen.getByText("Viewing the audit trail requires the admin role."),
    ).toBeInTheDocument();
  });

  /**
   * The section variant sits inside an otherwise-usable page, so it must not
   * carry a heading-weight presence — and it announces itself as a note, which
   * is what it is: an aside about a region, not the page's state.
   */
  it("renders the section variant as a compact note", () => {
    render(
      <PermissionDeniedState variant="section" title="Members are hidden" hint="Admins only." />,
    );

    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("Members are hidden. Admins only.");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        <PermissionDeniedState />
        <PermissionDeniedState variant="section" />
      </>,
    );
    await expectNoAxeViolations(container);
    restore();
  });
});
