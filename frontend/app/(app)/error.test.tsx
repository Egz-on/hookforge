import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import AppError from "./error";

/** What Next hands the boundary: the thrown error, plus the id it logged it under. */
function makeError(digest?: string): Error & { digest?: string } {
  return Object.assign(new Error("connect ECONNREFUSED 10.0.0.4:5432"), { digest });
}

describe("app/(app)/error", () => {
  it("retries the segment without leaving the console", async () => {
    const user = userEvent.setup();
    const reset = vi.fn();
    render(<AppError error={makeError("a1b2c3")} reset={reset} />);

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledOnce();
  });

  /**
   * The shell is already on screen when this mounts — it renders inside
   * `AppShell`'s `<main>` — so a second landmark here would give a screen reader
   * two places to call "main", and a "Back to home" link would offer an escape
   * from a page the sidebar is still attached to.
   */
  it("adds no landmark and no route home", () => {
    const { container } = render(<AppError error={makeError("a1b2c3")} reset={vi.fn()} />);

    expect(container.querySelector("main")).toBeNull();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows the digest as the support handle and never the raw message", () => {
    render(<AppError error={makeError("a1b2c3")} reset={vi.fn()} />);

    expect(screen.getByText("a1b2c3")).toBeInTheDocument();
    // A connection string on purpose: that is exactly the kind of internal
    // detail a production error carries into a message.
    expect(screen.queryByText(/ECONNREFUSED/)).not.toBeInTheDocument();
  });

  it("says so when the failure never reached the server", () => {
    render(<AppError error={makeError()} reset={vi.fn()} />);

    expect(screen.getByText(/client-side error/)).toBeInTheDocument();
  });

  /** The failure announces; the digest does not — a string of letters read aloud is noise. */
  it("announces the failure and not the reference", () => {
    render(<AppError error={makeError("a1b2c3")} reset={vi.fn()} />);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("This section didn't load");
    expect(alert).not.toHaveTextContent("a1b2c3");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<AppError error={makeError("a1b2c3")} reset={vi.fn()} />);

    await expectNoAxeViolations(container);
    restore();
  });
});
