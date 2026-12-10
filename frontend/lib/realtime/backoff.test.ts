import { describe, expect, it } from "vitest";

import { BASE_DELAY_MS, MAX_DELAY_MS, nextDelayMs } from "./backoff";

describe("nextDelayMs", () => {
  it("doubles the ceiling per attempt until the cap", () => {
    // Pin the RNG to just-under-one so the draw *is* the ceiling (floored).
    const top = () => 1 - Number.EPSILON;

    expect(nextDelayMs(0, top)).toBe(BASE_DELAY_MS - 1);
    expect(nextDelayMs(1, top)).toBe(2 * BASE_DELAY_MS - 1);
    expect(nextDelayMs(2, top)).toBe(4 * BASE_DELAY_MS - 1);
    expect(nextDelayMs(3, top)).toBe(8 * BASE_DELAY_MS - 1);
  });

  it("caps the ceiling at 30s no matter how far the attempts climb", () => {
    const top = () => 1 - Number.EPSILON;

    expect(nextDelayMs(5, top)).toBe(MAX_DELAY_MS - 1);
    expect(nextDelayMs(50, top)).toBe(MAX_DELAY_MS - 1);
    // 2^1024 overflows to Infinity; the cap must still win.
    expect(nextDelayMs(1024, top)).toBe(MAX_DELAY_MS - 1);
  });

  it("draws from the full window — zero is a legal delay", () => {
    expect(nextDelayMs(4, () => 0)).toBe(0);
  });

  it("stays inside [0, ceiling) across the whole unit interval", () => {
    for (const draw of [0, 0.25, 0.5, 0.75, 0.999]) {
      const delay = nextDelayMs(2, () => draw);
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThan(4 * BASE_DELAY_MS);
    }
  });

  it("treats a negative attempt as the first", () => {
    const top = () => 1 - Number.EPSILON;
    expect(nextDelayMs(-3, top)).toBe(BASE_DELAY_MS - 1);
  });
});
