import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { DeliveryState } from "@/lib/domain/types";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { STATE_LABEL, StatusPill, type StatusPillSize } from "./status-pill";

const STATES: DeliveryState[] = ["pending", "retrying", "success", "failed", "dead_letter"];
const SIZES: StatusPillSize[] = ["sm", "md"];

/** The label takes the status's `-text` variant, not the raw signal token. */
const TOKEN_CLASS: Record<DeliveryState, string> = {
  pending: "text-pending-text",
  retrying: "text-retrying-text",
  success: "text-success-text",
  failed: "text-failed-text",
  // The same token as `failed` on purpose — the two are told apart by their
  // label, which is what the "distinguishes every state by text" case guards.
  dead_letter: "text-failed-text",
};

describe("StatusPill", () => {
  it.each(STATES)("maps %s to its status token and its default label", (state) => {
    render(<StatusPill state={state} />);

    const pill = screen.getByText(STATE_LABEL[state]);
    expect(pill).toHaveClass(TOKEN_CLASS[state]);
  });

  it.each(STATES)("keeps %s off the accent — status is not interactivity", (state) => {
    render(<StatusPill state={state} />);

    const pill = screen.getByText(STATE_LABEL[state]);
    expect(pill.className).not.toMatch(/accent/);
  });

  /**
   * The guard behind the "colour is never the only signal" rule: strip the
   * classes and the five states must still be told apart by their text alone.
   * It carries more weight now than it did with four: `failed` and
   * `dead_letter` are the *same* red, so the label is the only thing between
   * them and a user cannot tell "one attempt failed" from "every attempt is
   * spent" without it.
   */
  it("distinguishes every state by text, not only by colour", () => {
    render(
      <>
        {STATES.map((state) => (
          <StatusPill key={state} state={state} />
        ))}
      </>,
    );

    const labels = STATES.map((state) => screen.getByText(STATE_LABEL[state]).textContent?.trim());

    expect(labels.every((label) => label !== undefined && label.length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(STATES.length);
  });

  it("hides the dot glyph from assistive technology — it only repeats the label", () => {
    const { container } = render(<StatusPill state="failed" />);

    const dot = container.querySelector("[aria-hidden='true']");
    expect(dot).not.toBeNull();
    expect(dot).toBeEmptyDOMElement();
  });

  it("lets a caller rename the state without removing the label", () => {
    render(<StatusPill state="retrying">BACKOFF</StatusPill>);

    expect(screen.getByText("BACKOFF")).toHaveClass("text-retrying-text");
    expect(screen.queryByText("Retrying")).not.toBeInTheDocument();
  });

  it.each(SIZES)("renders the %s size with the label intact", (size) => {
    render(<StatusPill state="success" size={size} />);

    expect(screen.getByText("Success")).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <>
        {STATES.map((state) => (
          <StatusPill key={state} state={state} />
        ))}
        {SIZES.map((size) => (
          <StatusPill key={size} state="failed" size={size} />
        ))}
      </>,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
