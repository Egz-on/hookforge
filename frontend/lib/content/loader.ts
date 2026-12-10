import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import matter from "gray-matter";

import { parseFrontmatter, type Frontmatter } from "./frontmatter";

/**
 * Build-time enumeration of `content/docs/**.mdx`. Runs under RSC / node only —
 * never import this (or anything that imports it) from a client component; the
 * fs calls would break the bundle. Types that clients need live in
 * `lib/content/types.ts` instead.
 */

export interface DocRecord {
  /** URL slug under `/docs` — `""` for the index page. */
  readonly slug: string;
  readonly frontmatter: Frontmatter;
  /** Raw MDX body (frontmatter stripped). */
  readonly body: string;
}

const DOCS_DIR = join(process.cwd(), "content", "docs");

/** `index.mdx` is the docs root — `/docs`, not `/docs/index`. */
function slugFromFilename(filename: string): string {
  const base = filename.replace(/\.mdx$/, "");
  return base === "index" ? "" : base;
}

export function getAllDocs(): DocRecord[] {
  const filenames = readdirSync(DOCS_DIR)
    .filter((name) => name.endsWith(".mdx"))
    .sort();

  return filenames.map((filename) => {
    const path = join(DOCS_DIR, filename);
    const { data, content } = matter(readFileSync(path, "utf8"));
    return {
      slug: slugFromFilename(filename),
      frontmatter: parseFrontmatter(data, `content/docs/${filename}`),
      body: content,
    };
  });
}

export function getDoc(slug: string): DocRecord | null {
  return getAllDocs().find((doc) => doc.slug === slug) ?? null;
}
