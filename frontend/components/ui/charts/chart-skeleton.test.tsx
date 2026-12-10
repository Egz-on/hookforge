import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { ChartSkeleton } from "./chart-skeleton";

describe("ChartSkeleton", () => {
  it("is hidden from assistive technology — the owning region announces the wait", () => {
    const { container } = render(<ChartSkeleton />);

    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });

  it("matches the height of the chart it stands in for", () => {
    const { container } = render(<ChartSkeleton height={240} />);

    const block = container.querySelector('span[style*="height"]') as HTMLElement;
    expect(block.style.height).toBe("240px");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<ChartSkeleton />);

    await expectNoAxeViolations(container);
    restore();
  });
});
