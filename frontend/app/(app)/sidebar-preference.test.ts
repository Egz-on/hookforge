import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_SIDEBAR_WIDTH,
  SIDEBAR_COOKIE,
  SIDEBAR_COOKIE_MAX_AGE_SECONDS,
  sidebarCookieLine,
  sidebarWidthFrom,
  writeSidebarWidth,
} from "./sidebar-preference";

/** Cookies are document state and `tests/setup.ts` clears storage, not the jar. */
afterEach(() => {
  document.cookie = `${SIDEBAR_COOKIE}=; Path=/; Max-Age=0`;
});

describe("sidebarWidthFrom", () => {
  it.each(["collapsed", "expanded"] as const)("keeps %s", (width) => {
    expect(sidebarWidthFrom(width)).toBe(width);
  });

  /**
   * The three ways there is no usable value: never set, set by an older build,
   * or edited by hand. All of them are the default rather than an error — the
   * worst a forged value buys is a nav of the other width.
   */
  it.each([undefined, null, "", "true", "COLLAPSED"])("falls back for %o", (value) => {
    expect(sidebarWidthFrom(value)).toBe(DEFAULT_SIDEBAR_WIDTH);
  });

  it("defaults to the wide nav, which is what the server renders for a first visit", () => {
    expect(DEFAULT_SIDEBAR_WIDTH).toBe("expanded");
  });
});

describe("sidebarCookieLine", () => {
  /**
   * `Path=/` is the load-bearing one: the layout that reads this cookie is
   * mounted under every console route, and a narrower scope would hide it from
   * exactly the request that needs it.
   */
  it("writes a root-scoped, lax, year-long preference", () => {
    const line = sidebarCookieLine("collapsed", "http:");

    expect(line).toContain(`${SIDEBAR_COOKIE}=collapsed`);
    // Anchored, because `toContain("Path=/")` is also true of `Path=/dashboard`
    // — a scope that would hide the cookie from every route but one.
    expect(line).toMatch(/(^|; )Path=\/(;|$)/);
    expect(line).toContain("SameSite=Lax");
    expect(line).toContain(`Max-Age=${SIDEBAR_COOKIE_MAX_AGE_SECONDS}`);
    // A year, so the choice outlives the seven-day session rather than being
    // re-made after every holiday.
    expect(SIDEBAR_COOKIE_MAX_AGE_SECONDS).toBeGreaterThan(365 * 24 * 60 * 60 - 1);
  });

  /** The server reads it; nothing else does. `httpOnly` would break the writer. */
  it("is not httpOnly, because the toggle that writes it runs in the page", () => {
    expect(sidebarCookieLine("collapsed", "https:")).not.toMatch(/httponly/i);
  });

  it("is Secure over https", () => {
    expect(sidebarCookieLine("expanded", "https:")).toContain("Secure");
  });

  /**
   * The e2e suite runs a production build over plain HTTP on 127.0.0.1. A
   * `Secure` cookie there is dropped by the browser silently, which would show up
   * as a nav that forgets its width in the one suite that proves it does not.
   */
  it("is not Secure over http", () => {
    expect(sidebarCookieLine("expanded", "http:")).not.toContain("Secure");
  });
});

describe("writeSidebarWidth", () => {
  it("puts the width where the next request will carry it", () => {
    writeSidebarWidth("collapsed");

    expect(document.cookie).toContain(`${SIDEBAR_COOKIE}=collapsed`);
  });

  it("overwrites rather than appending a second entry", () => {
    writeSidebarWidth("collapsed");
    writeSidebarWidth("expanded");

    expect(document.cookie).toContain(`${SIDEBAR_COOKIE}=expanded`);
    expect(document.cookie).not.toContain("collapsed");
  });
});
