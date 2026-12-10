import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { RollingNumber } from "./rolling-number";

describe("RollingNumber", () => {
  it("says the formatted value once, and hides the rolling digits", () => {
    const { container } = render(<RollingNumber value="12,840" />);

    expect(screen.getByText("12,840")).toHaveClass("sr-only");
    expect(container.querySelector("[aria-hidden='true']")).not.toBeNull();
    // A bare digit never matches on its own: each strip is one text node.
    expect(screen.queryByText("4")).not.toBeInTheDocument();
  });

  it("parks each digit's strip at its value", () => {
    const { container } = render(<RollingNumber value="97.5%" />);

    const strips = [...container.querySelectorAll<HTMLElement>(".hf-roll-strip")];
    expect(strips.map((strip) => strip.style.transform)).toEqual([
      "translateY(-90%)",
      "translateY(-70%)",
      "translateY(-50%)",
    ]);
  });

  it("keeps digit columns when the value grows on the left", () => {
    const { container, rerender } = render(<RollingNumber value="999" />);
    const onesBefore = container.querySelectorAll(".hf-roll-digit")[2];

    rerender(<RollingNumber value="1,000" />);

    // Keyed from the right: the ones column is the same node, so it rolls
    // from 9 to 0 instead of being replaced.
    const digits = container.querySelectorAll(".hf-roll-digit");
    expect(digits).toHaveLength(4);
    expect(digits[3]).toBe(onesBefore);
  });

  it("renders a value with no digits as plain text", () => {
    const { container } = render(<RollingNumber value="—" />);

    expect(screen.getByText("—")).not.toHaveClass("sr-only");
    expect(container.querySelector(".hf-roll")).toBeNull();
  });
});
