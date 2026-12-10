import { z } from "zod";

/**
 * The content-side analog of Zod-at-the-edge: every `content/docs/**.mdx` file
 * opens with this contract, and the loader parses-or-throws at build time. A
 * malformed doc fails `next build` loudly instead of shipping a blank page.
 */
export const FrontmatterSchema = z.object({
  /** The page `<h1>` and the `<title>` — "Python SDK", not "Python". */
  title: z.string().min(1),
  /** Meta description and the OG card subtitle. */
  description: z.string().min(1),
  /**
   * Global position in the nav — one ordering, defined once, consumed by the
   * sidebar, the prev/next pager, `generateStaticParams`, and the sitemap.
   */
  order: z.number().int().nonnegative(),
  /**
   * Sidebar group. Only grouped docs carry it (mirroring `mkdocs.yml`, where
   * "SDK Reference" is the one nested section); ungrouped docs render flat.
   */
  section: z.string().min(1).optional(),
  /**
   * Sidebar label when it differs from the title — the nav says "Home" and
   * "Python" where the pages say "Hookforge" and "Python SDK".
   */
  navLabel: z.string().min(1).optional(),
});

export type Frontmatter = z.infer<typeof FrontmatterSchema>;

/**
 * Named wrapper so the loader's error carries *which file* violated the
 * contract — a bare ZodError points at a schema, not at the doc to fix.
 */
export function parseFrontmatter(data: unknown, sourcePath: string): Frontmatter {
  const result = FrontmatterSchema.safeParse(data);
  if (!result.success) {
    throw new Error(
      `Invalid frontmatter in ${sourcePath}: ${result.error.issues
        .map((issue) => `${issue.path.join(".") || "(root)"} — ${issue.message}`)
        .join("; ")}`,
    );
  }
  return result.data;
}
