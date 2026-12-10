import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { BrandMark } from "./brand-mark";

describe("BrandMark", () => {
  /** Always shown beside the "Hookforge" name, so a second announcement is noise. */
  it("is decorative to assistive technology", () => {
    const { container } = render(<BrandMark />);
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("draws an accent hook around a text-coloured dot by default", () => {
    const { container } = render(<BrandMark />);
    const strokes = [...container.querySelectorAll("[stroke]")].map((el) =>
      el.getAttribute("stroke"),
    );
    expect(new Set(strokes)).toEqual(new Set(["var(--accent)"]));
    expect(container.querySelector("circle[fill]:not([fill='none'])")).toHaveAttribute(
      "fill",
      "currentColor",
    );
  });

  /** The favicon renders in Satori, which has no stylesheet to resolve tokens against. */
  it("takes literal colours for surfaces without a stylesheet", () => {
    const { container } = render(<BrandMark hookColor="white" dotColor="cyan" />);
    expect(container.querySelector("path")).toHaveAttribute("stroke", "white");
    expect(container.querySelector("circle[fill='cyan']")).toBeInTheDocument();
  });
});
