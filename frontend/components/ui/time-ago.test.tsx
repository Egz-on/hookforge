import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TimeAgo } from "./time-ago";

/**
 * The shared clock reads `Date.now()` when the first timestamp subscribes, so
 * pinning the system time pins "now" for the render.
 */

const NOW = new Date("2026-11-13T10:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TimeAgo", () => {
  it("says a past instant relative to now", () => {
    render(<TimeAgo value={new Date(NOW.getTime() - 3 * 60_000)} />);

    expect(screen.getByText("3 minutes ago")).toBeInTheDocument();
  });

  it("keeps a genuinely future instant in the future by default", () => {
    render(<TimeAgo value={new Date(NOW.getTime() + 7000)} />);

    expect(screen.getByText("in 7 seconds")).toBeInTheDocument();
  });

  it("clamps a `past` instant that is newer than the last tick to now", () => {
    // An arrival since the clock last ticked is not seven seconds in the future.
    render(<TimeAgo past value={new Date(NOW.getTime() + 7000)} />);

    expect(screen.getByText("now")).toBeInTheDocument();
  });

  it("carries the exact instant for machines and on hover", () => {
    const value = new Date(NOW.getTime() - 60_000);
    render(<TimeAgo past value={value} />);

    const time = screen.getByText("1 minute ago");
    expect(time).toHaveAttribute("dateTime", value.toISOString());
    expect(time).toHaveAttribute("title");
  });
});
