import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { Textarea } from "./textarea";

function Fixture(props: Record<string, unknown> = {}) {
  return (
    <>
      <label htmlFor="payload">Payload</label>
      <Textarea id="payload" {...props} />
    </>
  );
}

describe("Textarea", () => {
  it("takes multi-line input", async () => {
    const user = userEvent.setup();
    render(<Fixture />);

    const field = screen.getByRole("textbox", { name: "Payload" });
    await user.type(field, '{{"id": 1}');

    expect(field).toHaveValue('{"id": 1}');
  });

  it("defaults to a height that fits a small payload", () => {
    render(<Fixture />);

    expect(screen.getByRole("textbox")).toHaveAttribute("rows", "6");
  });

  /** The JSON editor is the only caller that wants monospace; nobody eyeballs the class. */
  it("switches to a code face only when asked", () => {
    const { rerender } = render(<Fixture />);
    expect(screen.getByRole("textbox").className).not.toContain("font-mono");

    rerender(<Fixture code />);
    expect(screen.getByRole("textbox").className).toContain("font-mono");
  });

  it("announces invalid as well as looking it", () => {
    render(<Fixture invalid />);

    expect(screen.getByRole("textbox")).toHaveAttribute("aria-invalid", "true");
  });

  it("lets a directly-set aria-invalid win over the alias", () => {
    render(<Fixture invalid aria-invalid={false} />);

    expect(screen.getByRole("textbox")).toHaveAttribute("aria-invalid", "false");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<Fixture code />);

    await expectNoAxeViolations(container);
    restore();
  });
});
