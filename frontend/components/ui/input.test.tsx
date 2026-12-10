import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { Input } from "./input";

describe("Input", () => {
  it("defaults to a text input", () => {
    render(<Input aria-label="Endpoint" />);
    expect(screen.getByRole("textbox", { name: "Endpoint" })).toHaveAttribute("type", "text");
  });

  it.each(["password", "number", "email", "url"] as const)("renders type=%s", (type) => {
    render(<Input aria-label="Field" type={type} />);
    expect(screen.getByLabelText("Field")).toHaveAttribute("type", type);
  });

  it("sets aria-invalid from the invalid prop", () => {
    render(<Input aria-label="Endpoint" invalid />);
    expect(screen.getByRole("textbox")).toHaveAttribute("aria-invalid", "true");
  });

  it("leaves aria-invalid off when valid, rather than announcing aria-invalid=false", () => {
    render(<Input aria-label="Endpoint" />);
    expect(screen.getByRole("textbox")).not.toHaveAttribute("aria-invalid");
  });

  it("lets an explicitly passed aria-invalid win over the prop", () => {
    render(<Input aria-label="Endpoint" invalid aria-invalid={false} />);
    expect(screen.getByRole("textbox")).toHaveAttribute("aria-invalid", "false");
  });

  it("accepts typed input", async () => {
    render(<Input aria-label="Endpoint" />);
    const input = screen.getByRole("textbox");
    await userEvent.type(input, "https://example.com");
    expect(input).toHaveValue("https://example.com");
  });

  it("blocks typing when disabled", async () => {
    render(<Input aria-label="Endpoint" disabled />);
    const input = screen.getByRole("textbox");
    await userEvent.type(input, "nope");
    expect(input).toHaveValue("");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        <Input aria-label="Plain" />
        <Input aria-label="Invalid" invalid />
        <Input aria-label="Disabled" disabled />
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
