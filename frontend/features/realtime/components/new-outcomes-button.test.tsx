import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { NewOutcomesButton } from "./new-outcomes-button";

describe("NewOutcomesButton", () => {
  it("renders nothing until there is something new — and nothing when the stream cannot tell", () => {
    const { container, rerender } = render(<NewOutcomesButton count={0} onShow={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<NewOutcomesButton count={null} onShow={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("names the count and asks to be clicked", () => {
    const onShow = vi.fn();
    render(<NewOutcomesButton count={12} onShow={onShow} />);

    const button = screen.getByRole("button", { name: "12 new outcomes, show them" });
    fireEvent.click(button);
    expect(onShow).toHaveBeenCalledTimes(1);
  });

  it("says outcome, singular, for one", () => {
    render(<NewOutcomesButton count={1} onShow={vi.fn()} />);

    expect(screen.getByRole("button", { name: "1 new outcome, show them" })).toBeInTheDocument();
  });
});
