import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { SkeletonPanel, SkeletonRows } from "./skeleton-block";

describe("SkeletonRows", () => {
  it("renders one row per requested row", () => {
    const { container } = render(<SkeletonRows rows={6} />);
    expect(container.firstElementChild?.children).toHaveLength(6);
  });

  it("never collapses to nothing", () => {
    // Zero would render an invisible wait, which is worse than an inaccurate one.
    const { container } = render(<SkeletonRows rows={0} />);
    expect(container.firstElementChild?.children).toHaveLength(1);
  });

  it("is hidden from the accessibility tree — the region that owns it announces", () => {
    const { container } = render(<SkeletonRows />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });
});

describe("SkeletonPanel", () => {
  it("hides the whole surface, chrome included", () => {
    const { container } = render(<SkeletonPanel />);

    // On the panel rather than only on the rows: the header slot is a region of
    // its own, and hiding the leaves would leave the frame to be walked past.
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });

  it("drops the header bar when the page already names the region", () => {
    const withHeader = render(<SkeletonPanel />).container.querySelectorAll("span").length;
    const withoutHeader = render(<SkeletonPanel header={false} />).container.querySelectorAll(
      "span",
    ).length;

    expect(withoutHeader).toBeLessThan(withHeader);
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        <SkeletonRows rows={3} />
        <SkeletonPanel />
        <SkeletonPanel header={false} rows={2} />
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
