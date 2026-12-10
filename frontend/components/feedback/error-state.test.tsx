import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { ErrorState } from "./error-state";

describe("ErrorState", () => {
  it("ships copy that stands on its own", () => {
    render(<ErrorState />);

    // The defaults matter: a caller with nothing useful to say about a failure
    // must still get a sentence rather than an empty panel.
    expect(screen.getByRole("alert")).toHaveTextContent("This didn't load");
  });

  it("prefers the caller's copy", () => {
    render(<ErrorState title="Deliveries are unavailable" description="The API returned a 503." />);

    expect(screen.getByText("Deliveries are unavailable")).toBeInTheDocument();
    expect(screen.getByText("The API returned a 503.")).toBeInTheDocument();
  });

  it("announces the failure through a live region", () => {
    render(<ErrorState title="Deliveries are unavailable" />);

    // `alert` and not `status`: a failure is not progress, and the polite queue
    // would let it wait behind whatever was already being read out.
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("renders no retry when there is nothing to retry", () => {
    render(<ErrorState />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("retries through a real button, reachable by keyboard", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(<ErrorState onRetry={onRetry} retryLabel="Reload deliveries" />);

    const retry = screen.getByRole("button", { name: "Reload deliveries" });
    await user.tab();
    expect(retry).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        <ErrorState onRetry={() => {}} />
        <ErrorState title="Nothing to retry" description="This one is terminal." />
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
