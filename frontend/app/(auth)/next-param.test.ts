import { describe, expect, it } from "vitest";

import { readNextParam } from "./next-param";

/** Next hands a page its search params as a promise; both call sites await it. */
function params(value: Record<string, string | string[] | undefined>) {
  return Promise.resolve(value);
}

describe("readNextParam", () => {
  it("passes a same-origin path through, query and all", async () => {
    await expect(readNextParam(params({ next: "/deliveries?tab=attempts" }))).resolves.toBe(
      "/deliveries?tab=attempts",
    );
  });

  it("is null when nothing was asked for", async () => {
    await expect(readNextParam(params({}))).resolves.toBeNull();
  });

  /**
   * The rejections themselves are `safeNextPath`'s and are covered there; what
   * this pins is that the page refuses rather than repairs, so the screens
   * interpolate a *missing* value into each other's hrefs instead of a hostile
   * one.
   */
  it.each(["//evil.example", "/\\evil.example", "https://evil.example/x", "relative"])(
    "refuses %s",
    async (hostile) => {
      await expect(readNextParam(params({ next: hostile }))).resolves.toBeNull();
    },
  );

  /**
   * Parameter pollution: `?next=/a&next=//evil.example` arrives as an array. It
   * is refused whole rather than read at index 0 — a duplicated parameter is
   * only ever a probe for a parser that disagrees with the next one down the
   * line, and this app writes exactly one.
   */
  it("refuses a repeated parameter outright", async () => {
    await expect(
      readNextParam(params({ next: ["/dashboard", "//evil.example"] })),
    ).resolves.toBeNull();
  });
});
