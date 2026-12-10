import GithubSlugger from "github-slugger";

import type { TocEntry } from "./types";

/**
 * Extract the h2/h3 tree from a raw MDX body for the scroll-spy TOC.
 *
 * This reads the *source*, not the compiled output — `next-mdx-remote/rsc`
 * returns a React element, which has no tree to walk without rendering it. The
 * ids must therefore reproduce what `rehype-slug` will generate: GitHub slugs
 * of the heading's text content. Both sides use `github-slugger`, and both
 * strip markdown decoration down to text first, so the ids agree by
 * construction; `toc.test.ts` pins that agreement.
 */

const FENCE = /^(```|~~~)/;
const HEADING = /^(#{2,3})\s+(.+?)\s*#*\s*$/;

/** Markdown inline decoration → the text content rehype-slug would see. */
function inlineText(markdown: string): string {
  return (
    markdown
      // Images before links, so the alt text survives and the URL does not.
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/_([^_]+)_/g, "$1")
      .trim()
  );
}

export function extractToc(body: string): TocEntry[] {
  const slugger = new GithubSlugger();
  const entries: TocEntry[] = [];
  let inFence = false;

  for (const line of body.split("\n")) {
    // A `#` inside a code fence is a comment, not a heading.
    if (FENCE.test(line.trimStart())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = HEADING.exec(line);
    if (!match) continue;

    const text = inlineText(match[2]!);
    entries.push({
      id: slugger.slug(text),
      text,
      depth: match[1]!.length as 2 | 3,
    });
  }

  return entries;
}
