import { describe, expect, it } from "vitest";

import { parseFrontmatter } from "./frontmatter";

const SOURCE = "content/docs/python-sdk.mdx";

/** The minimal valid contract — required fields only. */
const VALID = {
  title: "Python SDK",
  description: "Install and configure the Hookforge Python SDK.",
  order: 2,
};

describe("parseFrontmatter", () => {
  it("parses a valid frontmatter object and returns the typed data", () => {
    expect(parseFrontmatter(VALID, SOURCE)).toEqual(VALID);
  });

  it("names the offending file when the title is missing", () => {
    const { title: _title, ...missingTitle } = VALID;

    expect(() => parseFrontmatter(missingTitle, SOURCE)).toThrow(SOURCE);
    expect(() => parseFrontmatter(missingTitle, SOURCE)).toThrow(/title/);
  });

  it("rejects a non-integer order", () => {
    expect(() => parseFrontmatter({ ...VALID, order: 1.5 }, SOURCE)).toThrow(/order/);
  });

  it("rejects a negative order", () => {
    expect(() => parseFrontmatter({ ...VALID, order: -1 }, SOURCE)).toThrow(/order/);
  });

  it("accepts order 0 — the index page sorts first", () => {
    expect(parseFrontmatter({ ...VALID, order: 0 }, SOURCE).order).toBe(0);
  });

  it("accepts the optional section and navLabel", () => {
    const grouped = { ...VALID, section: "SDK Reference", navLabel: "Python" };

    expect(parseFrontmatter(grouped, SOURCE)).toEqual(grouped);
  });
});
