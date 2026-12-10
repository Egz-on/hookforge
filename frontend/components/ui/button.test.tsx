import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { Button, type ButtonSize, type ButtonVariant } from "./button";

const VARIANTS: ButtonVariant[] = ["primary", "secondary", "ghost", "danger"];
const SIZES: ButtonSize[] = ["sm", "md", "lg"];

describe("Button", () => {
  it.each(VARIANTS)("renders the %s variant as a button", (variant) => {
    render(<Button variant={variant}>Send</Button>);
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it.each(SIZES)("renders the %s size", (size) => {
    render(<Button size={size}>Send</Button>);
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it("defaults to type=button so it cannot submit a surrounding form by accident", () => {
    render(<Button>Send</Button>);
    expect(screen.getByRole("button")).toHaveAttribute("type", "button");
  });

  it("marks itself busy and blocks clicks while loading", async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Send
      </Button>,
    );

    const button = screen.getByRole("button");
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toBeDisabled();

    await userEvent.click(button, { pointerEventsCheck: 0 });
    expect(onClick).not.toHaveBeenCalled();
  });

  it("hides the leading icon while loading so the spinner is the only status", () => {
    render(
      <Button loading leadingIcon={<span data-testid="icon" />}>
        Send
      </Button>,
    );
    expect(screen.queryByTestId("icon")).not.toBeInTheDocument();
  });

  it("blocks clicks when disabled", async () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Send
      </Button>,
    );

    await userEvent.click(screen.getByRole("button"), { pointerEventsCheck: 0 });
    expect(onClick).not.toHaveBeenCalled();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        {VARIANTS.map((variant) => (
          <Button key={variant} variant={variant}>
            {variant}
          </Button>
        ))}
        <Button loading>loading</Button>
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
