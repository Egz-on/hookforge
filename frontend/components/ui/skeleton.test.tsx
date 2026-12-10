import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { Skeleton, type SkeletonVariant } from "./skeleton";

const VARIANTS: SkeletonVariant[] = ["line", "block", "circle"];

/** An animation utility that is *not* behind the `motion-safe:` guard. */
const UNGUARDED_ANIMATION = /(^|\s)animate-/;

/**
 * jsdom parses media queries but never evaluates them, so a stub is the only way
 * to put a test on the reduced-motion side of the branch.
 */
function stubReducedMotion(reduce: boolean): () => void {
  const previous = window.matchMedia;

  window.matchMedia = ((query: string) => ({
    matches: reduce && query.includes("prefers-reduced-motion: reduce"),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;

  return () => {
    window.matchMedia = previous;
  };
}

describe("Skeleton", () => {
  it.each(VARIANTS)("renders the %s variant", (variant) => {
    const { container } = render(<Skeleton variant={variant} />);
    expect(container.firstElementChild).toBeInTheDocument();
  });

  it("is hidden from the accessibility tree — the region that owns it announces", () => {
    const { container } = render(<Skeleton />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });

  it("hides the whole stack once, not every bar in it", () => {
    const { container } = render(<Skeleton lines={3} />);
    const root = container.firstElementChild;

    expect(root).toHaveAttribute("aria-hidden", "true");
    expect(root?.querySelectorAll("[aria-hidden]")).toHaveLength(0);
  });

  it("renders one bar per requested line", () => {
    const { container } = render(<Skeleton lines={4} />);
    expect(container.firstElementChild?.children).toHaveLength(4);
  });

  it.each([
    ["block", 2],
    ["circle", 3],
  ] as const)("ignores the line count for the %s variant", (variant, lines) => {
    const { container } = render(<Skeleton variant={variant} lines={lines} />);
    expect(container.firstElementChild?.children).toHaveLength(0);
  });

  it("carries no unguarded animation class when reduced motion is preferred", () => {
    const restore = stubReducedMotion(true);
    const { container } = render(<Skeleton lines={2} />);

    for (const bar of container.querySelectorAll("span")) {
      // The animation ships as `motion-safe:animate-pulse`, so reduced motion is
      // the absence of a matching rule rather than an override — nothing can
      // strand the placeholder mid-fade at opacity 0.
      expect(bar.className).not.toMatch(UNGUARDED_ANIMATION);
    }

    restore();
  });

  it("animates only behind the motion-safe guard", () => {
    const restore = stubReducedMotion(false);
    const { container } = render(<Skeleton />);

    expect(container.firstElementChild).toHaveClass("motion-safe:animate-pulse");
    expect(container.firstElementChild?.className).not.toMatch(UNGUARDED_ANIMATION);

    restore();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        {VARIANTS.map((variant) => (
          <Skeleton key={variant} variant={variant} />
        ))}
        <Skeleton lines={3} />
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
