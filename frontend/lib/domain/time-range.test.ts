import { describe, expect, it } from "vitest";

import {
  DEFAULT_TIME_RANGE,
  readTimeRange,
  resolveTimeRange,
  writeTimeRange,
  type TimeRange,
} from "./time-range";

const NOW = Date.parse("2026-07-21T09:20:00.000Z");

function params(query: string): URLSearchParams {
  return new URLSearchParams(query);
}

describe("readTimeRange", () => {
  it("answers the default for a bare URL", () => {
    expect(readTimeRange(params(""))).toEqual(DEFAULT_TIME_RANGE);
  });

  it.each(["1h", "7d"] as const)("reads the %s preset", (preset) => {
    expect(readTimeRange(params(`range=${preset}`))).toEqual({ preset, since: null, until: null });
  });

  it("drops an unknown preset rather than repairing it", () => {
    expect(readTimeRange(params("range=90d"))).toEqual(DEFAULT_TIME_RANGE);
  });

  it("reads a custom range with both bounds", () => {
    const range = readTimeRange(
      params("range=custom&from=2026-07-01T00:00:00.000Z&to=2026-07-02T00:00:00.000Z"),
    );
    expect(range).toEqual({
      preset: "custom",
      since: "2026-07-01T00:00:00.000Z",
      until: "2026-07-02T00:00:00.000Z",
    });
  });

  it.each([
    ["a missing bound", "range=custom&from=2026-07-01T00:00:00.000Z"],
    ["an unparsable bound", "range=custom&from=yesterday&to=2026-07-02T00:00:00.000Z"],
    [
      "an inverted window",
      "range=custom&from=2026-07-02T00:00:00.000Z&to=2026-07-01T00:00:00.000Z",
    ],
  ])("falls back to the default for a custom range with %s", (_label, query) => {
    expect(readTimeRange(params(query))).toEqual(DEFAULT_TIME_RANGE);
  });
});

describe("writeTimeRange", () => {
  it("serialises the default as an empty string — a clean address", () => {
    expect(writeTimeRange(DEFAULT_TIME_RANGE)).toBe("");
  });

  it("round-trips every non-default shape", () => {
    const ranges: TimeRange[] = [
      { preset: "1h", since: null, until: null },
      { preset: "7d", since: null, until: null },
      {
        preset: "custom",
        since: "2026-07-01T00:00:00.000Z",
        until: "2026-07-02T00:00:00.000Z",
      },
    ];
    for (const range of ranges) {
      expect(readTimeRange(params(writeTimeRange(range)))).toEqual(range);
    }
  });
});

describe("resolveTimeRange", () => {
  it("pins a preset against the caller's clock", () => {
    expect(resolveTimeRange({ preset: "1h", since: null, until: null }, NOW)).toEqual({
      sinceMs: NOW - 60 * 60_000,
      untilMs: NOW,
    });
    expect(resolveTimeRange({ preset: "7d", since: null, until: null }, NOW)).toEqual({
      sinceMs: NOW - 7 * 24 * 60 * 60_000,
      untilMs: NOW,
    });
  });

  it("uses the custom bounds verbatim when they are instants", () => {
    const resolved = resolveTimeRange(
      {
        preset: "custom",
        since: "2026-07-01T06:00:00.000Z",
        until: "2026-07-02T06:00:00.000Z",
      },
      NOW,
    );
    expect(resolved.sinceMs).toBe(Date.parse("2026-07-01T06:00:00.000Z"));
    expect(resolved.untilMs).toBe(Date.parse("2026-07-02T06:00:00.000Z"));
  });
});
