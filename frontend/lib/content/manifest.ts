import { getAllDocs, type DocRecord } from "./loader";
import type { DocNavEntry, DocsManifest, DocsSidebarGroup } from "./types";

/**
 * The spine of the docs surface. One ordered tree, derived from frontmatter,
 * consumed by the sidebar, the prev/next pager, the breadcrumb,
 * `generateStaticParams`, and `sitemap.ts` — there is exactly one ordering,
 * defined once. Structure parity with `mkdocs.yml`'s `nav` is enforced by
 * `manifest.test.ts`, not re-checked here.
 */

export function docHref(slug: string): string {
  return slug === "" ? "/docs" : `/docs/${slug}`;
}

function toNavEntry(doc: DocRecord): DocNavEntry {
  const { title, description, navLabel, section } = doc.frontmatter;
  return {
    slug: doc.slug,
    href: docHref(doc.slug),
    navLabel: navLabel ?? title,
    title,
    description,
    section: section ?? null,
  };
}

/** Consecutive docs sharing a `section` fold into one labelled sidebar group. */
function groupBySection(docs: readonly DocNavEntry[]): DocsSidebarGroup[] {
  const groups: { label: string | null; docs: DocNavEntry[] }[] = [];
  for (const doc of docs) {
    const last = groups.at(-1);
    if (last && last.label === doc.section) {
      last.docs.push(doc);
    } else {
      groups.push({ label: doc.section, docs: [doc] });
    }
  }
  return groups;
}

export function buildManifest(): DocsManifest {
  const records = [...getAllDocs()].sort((a, b) => a.frontmatter.order - b.frontmatter.order);

  const seenOrders = new Set<number>();
  for (const record of records) {
    if (seenOrders.has(record.frontmatter.order)) {
      // Two docs claiming one position is an authoring mistake the sidebar
      // would paper over nondeterministically — fail the build instead.
      throw new Error(
        `Duplicate docs nav order ${record.frontmatter.order} (content/docs/${
          record.slug || "index"
        }.mdx)`,
      );
    }
    seenOrders.add(record.frontmatter.order);
  }

  const docs = records.map(toNavEntry);
  return { docs, groups: groupBySection(docs) };
}

export interface DocNavContext {
  readonly entry: DocNavEntry;
  readonly prev: DocNavEntry | null;
  readonly next: DocNavEntry | null;
  /** Docs root → [section] → page; the docs-root crumb is the shell's job. */
  readonly breadcrumb: readonly string[];
}

/** Resolve one slug against the manifest — the pager/breadcrumb view-model. */
export function resolveDocNav(manifest: DocsManifest, slug: string): DocNavContext | null {
  const index = manifest.docs.findIndex((doc) => doc.slug === slug);
  if (index === -1) return null;

  const entry = manifest.docs[index]!;
  return {
    entry,
    prev: manifest.docs[index - 1] ?? null,
    next: manifest.docs[index + 1] ?? null,
    breadcrumb: entry.section ? [entry.section, entry.navLabel] : [entry.navLabel],
  };
}
