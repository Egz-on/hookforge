import { serialize } from "next-mdx-remote/serialize";
import { describe, expect, it } from "vitest";

import { getAllDocs } from "./loader";
import { docsMdxOptions } from "./mdx";

/**
 * Every authored doc must survive the real compile chain — remark-gfm, slugs,
 * autolink, Shiki, the raw-code stash, and the component allowlist. This is
 * what turns an authoring mistake (raw HTML, a stray `{`, an unknown
 * component) into a red test naming the file, instead of a broken `next
 * build` naming a stack frame.
 *
 * `serialize` compiles the same MDX the RSC path does; it does not render the
 * components, which is exactly the scope wanted here — rendering is the docs
 * page's e2e concern.
 */
/**
 * `# ` at column 0 is only an h1 *outside* a code fence — a bash or Python
 * comment inside one is fine and must not trip this. (A naive `/^# /m` did,
 * and pushed authors into mangling their fences to satisfy the test.)
 */
function headingOneLines(body: string): string[] {
  const lines: string[] = [];
  let inFence = false;
  for (const line of body.split("\n")) {
    if (/^(```|~~~)/.test(line.trimStart())) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && /^# /.test(line)) lines.push(line);
  }
  return lines;
}

describe("every content/docs/*.mdx compiles through the real pipeline", () => {
  const docs = getAllDocs();

  it("found the doc set", () => {
    expect(docs.length).toBeGreaterThan(0);
  });

  it.each(docs.map((doc) => [doc.slug === "" ? "index" : doc.slug, doc] as const))(
    "%s",
    async (_name, doc) => {
      await expect(
        serialize(doc.body, { mdxOptions: docsMdxOptions().mdxOptions }),
      ).resolves.toBeDefined();
    },
    30_000,
  );

  it.each(docs.map((doc) => [doc.slug === "" ? "index" : doc.slug, doc] as const))(
    "%s does not restate its h1 (the page renders the frontmatter title)",
    (_name, doc) => {
      expect(headingOneLines(doc.body)).toEqual([]);
    },
  );
});
