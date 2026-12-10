import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { WORKSPACE_ROLES } from "@/lib/domain/capability";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { ROLE_LABEL, RoleBadge, type RoleBadgeSize } from "./role-badge";

const SIZES: RoleBadgeSize[] = ["sm", "md"];

describe("RoleBadge", () => {
  it.each(WORKSPACE_ROLES)(
    "always renders the word for %s — colour is never the only signal",
    (role) => {
      render(<RoleBadge role={role} />);
      expect(screen.getByText(ROLE_LABEL[role])).toBeInTheDocument();
    },
  );

  it.each(WORKSPACE_ROLES)(
    "keeps %s off the accent and off the status tokens — a role is a fact, not a state",
    (role) => {
      render(<RoleBadge role={role} />);
      const pill = screen.getByText(ROLE_LABEL[role]);
      expect(pill.className).not.toMatch(/accent/);
      expect(pill.className).not.toMatch(/status|success|pending|retrying|failed/);
    },
  );

  it("emphasises the ranks that can change things and mutes the ones that cannot", () => {
    render(
      <>
        {WORKSPACE_ROLES.map((role) => (
          <RoleBadge key={role} role={role} />
        ))}
      </>,
    );

    expect(screen.getByText("Owner")).toHaveClass("text-text");
    expect(screen.getByText("Admin")).toHaveClass("text-text");
    expect(screen.getByText("Member")).toHaveClass("text-muted");
    expect(screen.getByText("Viewer")).toHaveClass("text-muted");
  });

  it("names every role distinctly — the label map is the whole difference", () => {
    const labels = WORKSPACE_ROLES.map((role) => ROLE_LABEL[role]);
    expect(new Set(labels).size).toBe(WORKSPACE_ROLES.length);
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        {WORKSPACE_ROLES.map((role) =>
          SIZES.map((size) => <RoleBadge key={`${role}-${size}`} role={role} size={size} />),
        )}
      </>,
    );
    await expectNoAxeViolations(container);
    restore();
  });
});
