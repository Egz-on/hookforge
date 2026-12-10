import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { Spinner } from "./spinner";

describe("Spinner", () => {
  it("announces that something is loading", () => {
    render(<Spinner />);
    expect(screen.getByText("Loading")).toBeInTheDocument();
  });

  it("takes a caller's label", () => {
    render(<Spinner label="Dispatching event" />);
    expect(screen.getByText("Dispatching event")).toBeInTheDocument();
  });

  /**
   * A `Button` in its loading state is already `aria-busy` and already carries a
   * label; a second announcement from the spinner inside it is noise.
   */
  it("says nothing when the parent already announces", () => {
    const { container } = render(<Spinner label={null} />);
    expect(container.textContent).toBe("");
  });

  it("hides the glyph itself from assistive technology", () => {
    const { container } = render(<Spinner />);
    expect(container.querySelector("[aria-hidden='true']")).toBeInTheDocument();
  });

  /**
   * The reduced-motion contract is the *absence* of an animation rule rather
   * than an override, so what is asserted is the guard: an unguarded
   * `animate-spin` would keep spinning for a reader who asked it not to.
   */
  it("guards its animation behind motion-safe", () => {
    const { container } = render(<Spinner />);
    const glyph = container.querySelector("[aria-hidden='true']");

    expect(glyph).toHaveClass("motion-safe:animate-spin");
    expect(glyph?.className).not.toMatch(/(^|\s)animate-/);
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<Spinner />);

    await expectNoAxeViolations(container);
    restore();
  });
});
