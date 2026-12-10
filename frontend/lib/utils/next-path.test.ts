import { describe, expect, it } from "vitest";

import { safeNextPath } from "./next-path";

/**
 * Built from char codes rather than written as literals: a NUL or a DEL pasted
 * into a source file is invisible in every diff and every review, which is
 * exactly the property that makes it worth testing for.
 */
const NUL = String.fromCharCode(0);
const DEL = String.fromCharCode(0x7f);

describe("safeNextPath", () => {
  it("keeps a same-origin path with its query and fragment", () => {
    expect(safeNextPath("/dashboard?tab=1#x")).toBe("/dashboard?tab=1#x");
    expect(safeNextPath("/")).toBe("/");
  });

  it("rejects a protocol-relative path", () => {
    // The value that looks most like a path and is not: `//evil.com` inherits
    // the current scheme and lands on somebody else's origin.
    expect(safeNextPath("//evil.com")).toBeNull();
    expect(safeNextPath("//evil.com/dashboard")).toBeNull();
  });

  it("rejects a backslash-leading path", () => {
    // Folded to `/` by the browser's URL parser, so this *is* `//evil.com`.
    expect(safeNextPath("/\\evil.com")).toBeNull();
    expect(safeNextPath("\\\\evil.com")).toBeNull();
  });

  it("rejects an absolute URL, including one pointing at our own origin", () => {
    expect(safeNextPath("https://evil.com")).toBeNull();
    expect(safeNextPath("http://localhost:3000/dashboard")).toBeNull();
    expect(safeNextPath("javascript:alert(1)")).toBeNull();
  });

  it("rejects a path carrying a control character", () => {
    // Browsers strip these before parsing, so the string this app checked and
    // the URL the browser requested would not be the same document.
    expect(safeNextPath(`/dash${NUL}board`)).toBeNull();
    expect(safeNextPath("/\tevil.com")).toBeNull();
    expect(safeNextPath("/dashboard\r\nSet-Cookie: x=1")).toBeNull();
    expect(safeNextPath(`/dashboard${DEL}`)).toBeNull();
  });

  it("rejects anything that is not a path at all", () => {
    expect(safeNextPath(null)).toBeNull();
    expect(safeNextPath(undefined)).toBeNull();
    expect(safeNextPath("")).toBeNull();
    expect(safeNextPath("dashboard")).toBeNull();
    expect(safeNextPath(" /dashboard")).toBeNull();
  });

  it("rejects a value longer than any real route", () => {
    expect(safeNextPath(`/${"a".repeat(2048)}`)).toBeNull();
  });
});
