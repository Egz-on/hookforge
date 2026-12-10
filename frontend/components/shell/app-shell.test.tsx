import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { AppShell } from "./app-shell";

function Example() {
  return (
    <AppShell
      topBar={
        <header>
          <button type="button">Account</button>
        </header>
      }
      sidebar={
        <nav aria-label="Main">
          {/* An external href, deliberately. This fixture wants a plain anchor,
              and `/endpoints` is a real route now — which Next's lint rule
              rightly insists is reached with `<Link>`. */}
          <a href="https://hookforge.dev/docs">Docs</a>
        </nav>
      }
    >
      <h1>Dashboard</h1>
    </AppShell>
  );
}

describe("AppShell", () => {
  it("renders each slot in its own landmark", () => {
    render(<Example />);

    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent("Dashboard");
  });

  /** The whole point of the link: it has to come before the chrome it skips. */
  it("puts the skip link first in the tab order", async () => {
    const user = userEvent.setup();
    render(<Example />);

    await user.tab();

    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveFocus();
  });

  it("points the skip link at a main region that can take focus", () => {
    render(<Example />);

    const main = screen.getByRole("main");
    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", "#main");
    expect(main).toHaveAttribute("id", "main");
    // Without this the browser scrolls to the anchor and leaves focus on the
    // link, so the next Tab walks straight back into the chrome just skipped.
    expect(main).toHaveAttribute("tabindex", "-1");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<Example />);

    await expectNoAxeViolations(container);
    restore();
  });
});
