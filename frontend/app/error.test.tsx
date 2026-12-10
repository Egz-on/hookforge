import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import RootError from "./error";

/** What Next hands the boundary: the thrown error, plus the id it logged it under. */
function makeError(digest?: string): Error & { digest?: string } {
  return Object.assign(new Error("connect ECONNREFUSED 10.0.0.4:5432"), { digest });
}

describe("app/error", () => {
  it("offers the segment retry", async () => {
    const user = userEvent.setup();
    const reset = vi.fn();
    render(<RootError error={makeError("a1b2c3")} reset={reset} />);

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledOnce();
  });

  it("shows the digest as the support handle and never the raw message", () => {
    render(<RootError error={makeError("a1b2c3")} reset={vi.fn()} />);

    expect(screen.getByText("a1b2c3")).toBeInTheDocument();
    // The message is a connection string here on purpose — that is exactly the
    // kind of internal detail a production error carries.
    expect(screen.queryByText(/ECONNREFUSED/)).not.toBeInTheDocument();
  });

  it("says so when the failure never reached the server", () => {
    render(<RootError error={makeError()} reset={vi.fn()} />);
    expect(screen.getByText(/client-side error/)).toBeInTheDocument();
  });

  it("keeps a way out that does not depend on the router", () => {
    render(<RootError error={makeError("a1b2c3")} reset={vi.fn()} />);
    expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute("href", "/");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<RootError error={makeError("a1b2c3")} reset={vi.fn()} />);

    await expectNoAxeViolations(container);
    restore();
  });
});
