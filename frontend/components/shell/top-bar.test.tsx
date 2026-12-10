import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { TopBar } from "./top-bar";

describe("TopBar", () => {
  it("is a banner landmark whose brand mark routes to the dashboard", () => {
    render(<TopBar />);

    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Hookforge" })).toHaveAttribute("href", "/dashboard");
  });

  it("renders whatever the shell root puts in each slot", () => {
    render(
      <TopBar
        workspaceSwitcher={<button type="button">acme</button>}
        commandTrigger={<button type="button">Search</button>}
        userMenu={<button type="button">Account</button>}
      />,
    );

    expect(screen.getByRole("button", { name: "acme" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
  });

  /** Every slot is optional so the loading state can mount the chrome with nothing behind it. */
  it("renders with no slots filled", () => {
    render(<TopBar />);

    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <TopBar
        workspaceSwitcher={<button type="button">acme</button>}
        commandTrigger={<button type="button">Search</button>}
        userMenu={<button type="button">Account</button>}
      />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
