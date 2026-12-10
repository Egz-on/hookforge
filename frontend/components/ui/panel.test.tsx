import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { Panel, type PanelVariant } from "./panel";

const VARIANTS: PanelVariant[] = ["panel", "raised"];

describe("Panel", () => {
  it.each(VARIANTS)("renders the %s variant with its content", (variant) => {
    render(<Panel variant={variant}>Body</Panel>);
    expect(screen.getByText("Body")).toBeInTheDocument();
  });

  it("gives only the raised variant a shadow, so depth stays a hierarchy", () => {
    const { container: flat } = render(<Panel>Body</Panel>);
    const { container: raised } = render(<Panel variant="raised">Body</Panel>);

    expect(flat.firstElementChild).not.toHaveClass("shadow-panel");
    expect(raised.firstElementChild).toHaveClass("shadow-panel");
  });

  it("renders the header and footer slots only when they are passed", () => {
    const { rerender } = render(<Panel>Body</Panel>);
    expect(screen.queryByText("Head")).not.toBeInTheDocument();
    expect(screen.queryByText("Foot")).not.toBeInTheDocument();

    rerender(
      <Panel header="Head" footer="Foot">
        Body
      </Panel>,
    );
    expect(screen.getByText("Head")).toBeInTheDocument();
    expect(screen.getByText("Foot")).toBeInTheDocument();
  });

  it("keeps a focusable control in a slot reachable", () => {
    render(<Panel footer={<button type="button">Rotate</button>}>Body</Panel>);
    expect(screen.getByRole("button", { name: "Rotate" })).toBeInTheDocument();
  });

  it("becomes a landmark when rendered as a labelled section", () => {
    render(
      <Panel as="section" aria-label="Recent deliveries">
        Body
      </Panel>,
    );
    expect(screen.getByRole("region", { name: "Recent deliveries" })).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        {VARIANTS.map((variant) => (
          <Panel key={variant} variant={variant} header="Head" footer="Foot">
            {variant}
          </Panel>
        ))}
        <Panel as="section" aria-label="Deliveries">
          Body
        </Panel>
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
