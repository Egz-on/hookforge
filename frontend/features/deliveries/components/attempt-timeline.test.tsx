import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { DeliveryAttempt } from "@/lib/domain/types";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { AttemptTimeline } from "./attempt-timeline";

/**
 * The append-only log — and the one surface in the console that renders bytes
 * from a server this app does not control.
 */

function attempt(overrides: Partial<DeliveryAttempt> = {}): DeliveryAttempt {
  return {
    id: "1b0e94a7-3c62-4d18-9f05-8a7e2c4b6d39",
    deliveryId: "2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206",
    attemptNumber: 1,
    attemptedAt: new Date("2026-07-21T09:14:22.275Z"),
    httpStatusCode: 200,
    latencyMs: 143,
    responseBody: '{"ok":true}',
    status: "success",
    ...overrides,
  };
}

describe("AttemptTimeline", () => {
  it("renders the attempts oldest first, as the engine wrote them", () => {
    render(
      <AttemptTimeline
        attempts={[
          attempt({ id: "a", attemptNumber: 1, httpStatusCode: 503 }),
          attempt({ id: "b", attemptNumber: 2, httpStatusCode: 200 }),
        ]}
      />,
    );

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    // An escalating backoff only reads as escalating in the order it happened.
    expect(items[0]).toHaveTextContent("503");
    expect(items[1]).toHaveTextContent("200");
  });

  it("says a queued delivery has no attempts rather than rendering an empty list", () => {
    render(<AttemptTimeline attempts={[]} />);

    expect(screen.getByText("No attempts yet")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("distinguishes 'no response' from a response of zero", () => {
    render(
      <AttemptTimeline
        attempts={[
          attempt({ httpStatusCode: null, latencyMs: null, responseBody: null, status: "timeout" }),
        ]}
      />,
    );

    expect(screen.getByText(/never got one/)).toBeInTheDocument();
    // An em dash, not `0` — a measurement nobody took is not a measurement of zero.
    expect(screen.getByRole("listitem")).toHaveTextContent("—");
  });

  /**
   * The XSS case, and the reason this file exists at all.
   *
   * `response_body` is whatever a third-party endpoint answered with. React
   * escapes a string child, so the markup below has to arrive on screen as those
   * literal characters — no element, no `onerror`, nothing that could run.
   */
  it("renders a response body containing markup as literal text", async () => {
    const user = userEvent.setup();
    const hostile = '<img src=x onerror="alert(1)"><script>alert(2)</script>';

    const { container } = render(
      <AttemptTimeline attempts={[attempt({ responseBody: hostile })]} />,
    );

    await user.click(screen.getByText("Response body"));

    expect(screen.getByText(hostile)).toBeInTheDocument();
    // The proof, rather than the implication: no element was created from it.
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
  });

  /**
   * Defence in depth over the backend's own truncation. A body longer than the
   * cap is either a contract change or a backend that stopped truncating, and
   * neither should put half a megabyte of a stranger's output into the DOM.
   */
  it("caps a body the server did not truncate, and says that it did", async () => {
    const user = userEvent.setup();
    const huge = "x".repeat(10_000);

    render(<AttemptTimeline attempts={[attempt({ responseBody: huge })]} />);

    await user.click(screen.getByText(/Response body/));

    const rendered = screen.getByText(/^x+$/);
    expect(rendered.textContent!.length).toBeLessThan(huge.length);
    expect(screen.getByText(/first 4096 characters/)).toBeInTheDocument();
  });

  it("keeps the body behind a disclosure so a long log stays scannable", () => {
    render(<AttemptTimeline attempts={[attempt()]} />);

    // Present in the DOM but not expanded — `<details>` is the platform control
    // for exactly this, keyboard-operable with no JavaScript of ours.
    expect(screen.getByText("Response body").closest("details")).not.toHaveAttribute("open");
  });

  it("carries the attempt's own status word rather than borrowing a delivery pill", () => {
    render(<AttemptTimeline attempts={[attempt({ status: "timeout" })]} />);

    expect(screen.getByText("timeout")).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <AttemptTimeline
        attempts={[
          attempt({ id: "a", attemptNumber: 1, httpStatusCode: 503, status: "failed" }),
          attempt({ id: "b", attemptNumber: 2, httpStatusCode: null, responseBody: null }),
        ]}
      />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
