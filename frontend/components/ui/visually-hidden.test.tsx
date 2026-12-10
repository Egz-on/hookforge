import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { VisuallyHidden } from "./visually-hidden";

describe("VisuallyHidden", () => {
  /**
   * The whole contract in one assertion: `display: none` would also hide it from
   * the accessibility tree, which is the opposite of the point. If this ever
   * starts failing, the text has stopped being announced.
   */
  it("stays in the accessibility tree", () => {
    render(<VisuallyHidden>Delivery succeeded</VisuallyHidden>);
    expect(screen.getByText("Delivery succeeded")).toBeInTheDocument();
  });

  it("clips itself rather than hiding", () => {
    render(<VisuallyHidden>Delivery succeeded</VisuallyHidden>);
    expect(screen.getByText("Delivery succeeded")).toHaveClass("sr-only");
  });

  it("renders as the element the mount point needs", () => {
    render(
      <table>
        <VisuallyHidden as="caption">Recent deliveries</VisuallyHidden>
        <tbody>
          <tr>
            <td>row</td>
          </tr>
        </tbody>
      </table>,
    );

    expect(screen.getByText("Recent deliveries").tagName).toBe("CAPTION");
  });

  it("keeps a caller's classes alongside the clip", () => {
    render(<VisuallyHidden className="focus:not-sr-only">Skip to content</VisuallyHidden>);

    const element = screen.getByText("Skip to content");
    expect(element).toHaveClass("sr-only");
    expect(element).toHaveClass("focus:not-sr-only");
  });
});
