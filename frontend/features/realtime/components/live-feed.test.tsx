import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { LiveDeliveryEvent } from "@/lib/domain/types";
import { shortId } from "@/lib/utils/format";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { LiveFeed } from "./live-feed";

/**
 * A pure component fed canned rows: labels resolve or fall back, the pill and
 * the formatter carry each row's facts, and the live region speaks in rolled-up
 * sentences on a slow clock — never per row.
 */

const ENDPOINT_ID = "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5";
const UNKNOWN_ID = "deadbeef-0000-4000-8000-000000000000";

const LABELS: ReadonlyMap<string, string> = new Map([
  [ENDPOINT_ID, "api.acme.example/hooks/orders"],
]);

let eventSeq = 0;
function makeEvent(overrides: Partial<LiveDeliveryEvent> = {}): LiveDeliveryEvent {
  eventSeq += 1;
  return {
    deliveryId: `00000000-0000-4000-8000-${String(eventSeq).padStart(12, "0")}`,
    endpointId: ENDPOINT_ID,
    state: "success",
    latencyMs: 143,
    error: null,
    receivedAt: new Date(),
    ...overrides,
  };
}

const NOOP = () => {};

afterEach(() => {
  vi.useRealTimers();
});

describe("LiveFeed", () => {
  it("renders a row per event with the endpoint's label and its facts", () => {
    render(
      <LiveFeed
        rows={[makeEvent({ latencyMs: 143 })]}
        endpointLabels={LABELS}
        paused={false}
        onTogglePause={NOOP}
      />,
    );

    // Host and path are styled apart, so the label is one element's text
    // content rather than one text node — its title carries the whole of it.
    expect(screen.getByTitle("api.acme.example/hooks/orders")).toHaveTextContent(
      "api.acme.example/hooks/orders",
    );
    expect(screen.getByText("Success")).toBeInTheDocument();
    expect(screen.getByText("143ms")).toBeInTheDocument();
  });

  it("links each outcome to its delivery", () => {
    const event = makeEvent();
    render(<LiveFeed rows={[event]} endpointLabels={LABELS} paused={false} onTogglePause={NOOP} />);

    expect(screen.getByRole("link", { name: `#${shortId(event.deliveryId)}` })).toHaveAttribute(
      "href",
      `/deliveries/${event.deliveryId}`,
    );
  });

  it("narrows to failures with Problems only, and says so when there are none", () => {
    const { rerender } = render(
      <LiveFeed
        rows={[makeEvent({ state: "dead_letter", error: "http_503" }), makeEvent()]}
        endpointLabels={LABELS}
        paused={false}
        onTogglePause={NOOP}
      />,
    );
    const list = () => screen.getByRole("list", { name: "Live delivery feed, newest first" });
    expect(within(list()).getAllByRole("listitem")).toHaveLength(2);

    const toggle = screen.getByRole("button", { name: "Problems only" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(within(list()).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list()).getByText("Dead-letter")).toBeInTheDocument();

    // A view of what it was given, not a valve: all-success rows leave it empty.
    rerender(
      <LiveFeed rows={[makeEvent()]} endpointLabels={LABELS} paused={false} onTogglePause={NOOP} />,
    );
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.getByText(/No failures among the latest 1 outcomes/)).toBeInTheDocument();
  });

  it("falls back to the short id, dimmed, when no label is known", () => {
    render(
      <LiveFeed
        rows={[makeEvent({ endpointId: UNKNOWN_ID })]}
        endpointLabels={LABELS}
        paused={false}
        onTogglePause={NOOP}
      />,
    );

    const fallback = screen.getByText(shortId(UNKNOWN_ID));
    expect(fallback).toHaveClass("text-faint");
  });

  it("renders a missing latency as an em dash and the error in mono", () => {
    render(
      <LiveFeed
        rows={[makeEvent({ state: "dead_letter", latencyMs: null, error: "http_500" })]}
        endpointLabels={LABELS}
        paused={false}
        onTogglePause={NOOP}
      />,
    );

    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("Dead-letter")).toBeInTheDocument();
    expect(screen.getByText("http_500")).toHaveClass("font-mono");
  });

  it("offers the pause toggle and reflects the paused state", () => {
    const onTogglePause = vi.fn();
    const { rerender } = render(
      <LiveFeed rows={[]} endpointLabels={LABELS} paused={false} onTogglePause={onTogglePause} />,
    );

    const button = screen.getByRole("button", { name: "Pause live updates" });
    expect(button).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(button);
    expect(onTogglePause).toHaveBeenCalledTimes(1);

    // The state itself is the screen's — this component only reflects it.
    rerender(
      <LiveFeed rows={[]} endpointLabels={LABELS} paused={true} onTogglePause={onTogglePause} />,
    );
    expect(screen.getByRole("button", { name: "Resume live updates" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("says it is waiting when there are no rows yet", () => {
    render(<LiveFeed rows={[]} endpointLabels={LABELS} paused={false} onTogglePause={NOOP} />);

    expect(screen.getByText(/Waiting for deliveries/)).toBeInTheDocument();
  });

  it("announces a rolled-up failure summary, not per-row updates", () => {
    vi.useFakeTimers();

    const rows = [
      makeEvent({ state: "failed", error: "http_500" }),
      makeEvent({ state: "dead_letter", error: "http_503" }),
      makeEvent({ state: "success" }),
    ];

    render(<LiveFeed rows={rows} endpointLabels={LABELS} paused={false} onTogglePause={NOOP} />);

    const region = screen.getByRole("status");
    // Silent until the throttle interval elapses — three arrivals, zero announcements.
    expect(region).toHaveTextContent("");

    act(() => {
      vi.advanceTimersByTime(20_000);
    });

    expect(region).toHaveTextContent("2 deliveries failed in the last minute.");
  });

  it("keeps the scrollable list keyboard-reachable", () => {
    render(
      <LiveFeed rows={[makeEvent()]} endpointLabels={LABELS} paused={false} onTogglePause={NOOP} />,
    );

    const list = screen.getByRole("list", { name: "Live delivery feed, newest first" });
    expect(list).toHaveAttribute("tabindex", "0");
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(
      <LiveFeed
        rows={[
          makeEvent(),
          makeEvent({ endpointId: UNKNOWN_ID, state: "failed", error: "transport_error" }),
        ]}
        endpointLabels={LABELS}
        paused={false}
        onTogglePause={NOOP}
      />,
    );

    await expectNoAxeViolations(container);
    restore();
  });
});
