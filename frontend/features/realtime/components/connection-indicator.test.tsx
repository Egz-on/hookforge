import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { ConnectionIndicator } from "./connection-indicator";

import type { ConnectionStatus } from "../hooks/use-connection-status";

/**
 * The pill's two invariants: the word is always there (colour never carries the
 * state alone), and the region is a polite live region so a transition is
 * announced exactly once.
 */

const STATUSES: ReadonlyArray<[ConnectionStatus, string]> = [
  ["live", "Live"],
  ["reconnecting", "Reconnecting"],
  ["offline", "Offline"],
];

describe("ConnectionIndicator", () => {
  it.each(STATUSES)("renders %s as its word, not colour alone", (status, label) => {
    render(<ConnectionIndicator status={status} />);

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("is a polite live region", () => {
    render(<ConnectionIndicator status="live" />);

    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toHaveTextContent("Live");
  });

  it("hides the dot from assistive technology — it only repeats the word", () => {
    const { container } = render(<ConnectionIndicator status="reconnecting" />);

    const dot = container.querySelector("[aria-hidden='true']");
    expect(dot).not.toBeNull();
    expect(dot).toBeEmptyDOMElement();
  });

  it("gives the three statuses three distinct words", () => {
    render(
      <>
        {STATUSES.map(([status]) => (
          <ConnectionIndicator key={status} status={status} />
        ))}
      </>,
    );

    const words = STATUSES.map(([, label]) => screen.getByText(label).textContent?.trim());
    expect(new Set(words).size).toBe(STATUSES.length);
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        {STATUSES.map(([status]) => (
          <ConnectionIndicator key={status} status={status} />
        ))}
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
