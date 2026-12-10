import { serialize } from "next-mdx-remote/serialize";
import { describe, expect, it } from "vitest";

import { docsMdxOptions } from "./mdx";

/**
 * The allowlist is exercised through the real compile chain — the same
 * `serialize` + `docsMdxOptions()` pipeline `docs-compile.test.ts` runs the
 * authored docs through — so these tests pin what an authoring mistake does
 * (fail the build with the plugin's message), not just what the visitor throws
 * on a hand-built tree.
 */
function compile(source: string) {
  return serialize(source, { mdxOptions: docsMdxOptions().mdxOptions });
}

/** The valid-doc test loads Shiki for its fence — give the first run room. */
const SHIKI_TIMEOUT = 30_000;

describe("rehypeComponentAllowlist through the real MDX pipeline", () => {
  it("rejects a component outside the allowlist", async () => {
    await expect(compile("Before.\n\n<Widget />\n\nAfter.")).rejects.toThrow(
      /<Widget> is not an allowlisted docs component/,
    );
  });

  it("rejects a fragment", async () => {
    const source = ["<>", "", "Grouped for no reason.", "", "</>"].join("\n");

    await expect(compile(source)).rejects.toThrow(
      /<fragment> is not an allowlisted docs component/,
    );
  });

  /**
   * The ESM check cannot live in the rehype allowlist: `next-mdx-remote`
   * appends a remove-imports-exports plugin that deletes every `mdxjsEsm` node
   * at the remark stage, before any rehype plugin runs. `remarkForbidEsm`
   * (mdx.ts) is registered *before* that removal, which is what makes this
   * rejection reachable instead of a silent strip.
   */
  it("rejects an import statement — MDX ESM executes at compile time", async () => {
    await expect(compile('import { Chart } from "./chart";\n\nBody.')).rejects.toThrow(
      /import\/export is not allowed/,
    );
  });

  it("rejects a JS expression block", async () => {
    await expect(compile("The answer is {1+1}.")).rejects.toThrow(
      /JS expressions \({…}\) are not allowed/,
    );
  });

  it("rejects a JSX-expression attribute — string literals only", async () => {
    const source = ['<Callout kind={"note"}>', "", "Body.", "", "</Callout>"].join("\n");

    await expect(compile(source)).rejects.toThrow(/JSX attribute expressions are not allowed/);
  });

  it(
    "compiles a valid doc built from the allowlisted components",
    async () => {
      // Blank lines inside the JSX blocks, so MDX parses the inner markdown.
      const source = [
        '<Callout kind="note" title="T">',
        "",
        "A **markdown** body.",
        "",
        "</Callout>",
        "",
        "<CodeTabs>",
        "",
        '<CodeTab label="Python">',
        "",
        "```python",
        'print("hello")',
        "```",
        "",
        "</CodeTab>",
        "",
        "</CodeTabs>",
        "",
        "<DocCards>",
        "",
        '<DocCard title="X" href="/docs">',
        "",
        "Where to go next.",
        "",
        "</DocCard>",
        "",
        "</DocCards>",
      ].join("\n");

      await expect(compile(source)).resolves.toBeDefined();
    },
    SHIKI_TIMEOUT,
  );
});
