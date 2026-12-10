import { describe, expect, it } from "vitest";

import { getHighlighter, highlight } from "./highlight";

/** The first call builds the highlighter and loads grammars — give it room. */
const SHIKI_TIMEOUT = 30_000;

describe("highlight", () => {
  it(
    "emits dual-theme HTML with both --shiki-dark and --shiki-light, stable across calls",
    async () => {
      const first = await highlight("const x = 1", "ts");
      const second = await highlight("const x = 1", "ts");

      expect(first).toContain("--shiki-dark");
      expect(first).toContain("--shiki-light");
      expect(second).toBe(first);
      expect(first).toMatchSnapshot();
    },
    SHIKI_TIMEOUT,
  );

  it(
    'resolves the "py" alias to the same output as "python"',
    async () => {
      const code = 'print("hello")';

      expect(await highlight(code, "py")).toBe(await highlight(code, "python"));
    },
    SHIKI_TIMEOUT,
  );

  it(
    "falls back for an unknown language instead of throwing",
    async () => {
      const html = await highlight("+[----->+++<]>.", "brainfuck");

      expect(html).toContain("<pre");
      // The code survives as plain text (Shiki escapes `<`, so match around it).
      expect(html).toContain("+[----->+++");
    },
    SHIKI_TIMEOUT,
  );
});

describe("getHighlighter", () => {
  it("returns the same module-level highlighter promise on every call", () => {
    expect(getHighlighter()).toBe(getHighlighter());
  });
});
