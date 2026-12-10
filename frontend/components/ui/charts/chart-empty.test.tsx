import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Button } from "@/components/ui/button";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { ChartEmpty } from "./chart-empty";

describe("ChartEmpty", () => {
  it("says what an empty window means and offers the way out", () => {
    render(<ChartEmpty action={<Button variant="secondary">Widen the range</Button>} />);

    expect(screen.getByText("No completed deliveries in this window")).toBeInTheDocument();
    // The action is a real focusable control, because it is the only route out.
    expect(screen.getByRole("button", { name: "Widen the range" })).toBeInTheDocument();
  });

  it("stands alone without an action", () => {
    render(<ChartEmpty />);

    expect(screen.getByText("No completed deliveries in this window")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <ChartEmpty action={<Button variant="secondary">Widen the range</Button>} />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
