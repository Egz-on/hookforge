import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { Button } from "./button";
import { EmptyState } from "./empty-state";

describe("EmptyState", () => {
  it("renders the title on its own", () => {
    render(<EmptyState title="No deliveries yet" />);
    expect(screen.getByText("No deliveries yet")).toBeInTheDocument();
  });

  it("renders the description and icon when given", () => {
    render(
      <EmptyState
        title="No deliveries yet"
        description="Send a test event to see the first attempt."
        icon={<svg data-testid="icon" />}
      />,
    );

    expect(screen.getByText("Send a test event to see the first attempt.")).toBeInTheDocument();
    expect(screen.getByTestId("icon")).toBeInTheDocument();
  });

  it("hides the icon from screen readers — the title already says it", () => {
    const { container } = render(<EmptyState title="Empty" icon={<svg data-testid="icon" />} />);
    expect(container.querySelector("[aria-hidden='true']")).toContainElement(
      screen.getByTestId("icon"),
    );
  });

  it("keeps the action focusable and clickable", async () => {
    const user = userEvent.setup();
    render(<EmptyState title="No deliveries yet" action={<Button>Send test event</Button>} />);

    const action = screen.getByRole("button", { name: "Send test event" });
    await user.tab();
    expect(action).toHaveFocus();
  });

  it("becomes a landmark when rendered as a labelled section", () => {
    render(<EmptyState as="section" aria-label="Deliveries" title="No deliveries yet" />);
    expect(screen.getByRole("region", { name: "Deliveries" })).toBeInTheDocument();
  });

  /**
   * B5 is opt-in: an empty *result* (a filter that matched nothing) is seen
   * many times a day and must stay still. The stagger itself is CSS
   * (`.hf-empty-enter` in `globals.css`) and is checked in a real browser.
   */
  it("stays still unless the caller opts into the first-run entrance", () => {
    const { container, rerender } = render(<EmptyState title="Nothing matched that filter" />);
    expect(container.firstElementChild).not.toHaveClass("hf-empty-enter");

    rerender(<EmptyState entrance title="No endpoints yet" />);
    expect(container.firstElementChild).toHaveClass("hf-empty-enter");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        <EmptyState
          title="No deliveries yet"
          description="Send a test event to see the first attempt."
          icon={<svg />}
          action={<Button>Send test event</Button>}
        />
        <EmptyState title="Nothing matched that filter" />
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
