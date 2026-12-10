import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MDXRemote } from "next-mdx-remote/rsc";

import { docsMdxComponents } from "@/components/docs/mdx-components";
import { DocsShell } from "@/components/docs/docs-shell";
import { getDoc } from "@/lib/content/loader";
import { buildManifest, resolveDocNav } from "@/lib/content/manifest";
import { docsMdxOptions } from "@/lib/content/mdx";
import { extractToc } from "@/lib/content/toc";
import { breadcrumbs, techArticle } from "@/lib/seo/jsonld";
import { buildMetadata } from "@/lib/seo/metadata";

/**
 * Shared renderer for `/docs` (slug `""`) and `/docs/[slug]`. Two route files
 * instead of one optional catch-all because Next 16 refuses metadata-image
 * routes beneath `[[...slug]]` ("optional catch-all must be the last part of
 * the URL") — and the per-docs `opengraph-image` matters more than the plan's
 * literal folder shape. The doc set is flat, so a single dynamic segment
 * loses nothing.
 */

export function docMetadata(slug: string): Metadata {
  const doc = getDoc(slug);
  if (!doc) return {};
  return buildMetadata({
    title: doc.frontmatter.title,
    description: doc.frontmatter.description,
    path: doc.slug === "" ? "/docs" : `/docs/${doc.slug}`,
    ogType: "article",
  });
}

export async function DocPage({ slug }: { slug: string }) {
  const doc = getDoc(slug);
  if (!doc) notFound();

  const manifest = buildManifest();
  const nav = resolveDocNav(manifest, slug);
  if (!nav) notFound();

  const jsonLd = [
    techArticle({
      title: doc.frontmatter.title,
      description: doc.frontmatter.description,
      path: nav.entry.href,
    }),
    breadcrumbs([
      { name: "Docs", path: "/docs" },
      ...(nav.entry.section ? [{ name: nav.entry.section }] : []),
      { name: nav.entry.navLabel, path: nav.entry.href },
    ]),
  ];

  return (
    <DocsShell manifest={manifest} nav={nav} toc={extractToc(doc.body)}>
      <script
        type="application/ld+json"
        // Build-time JSON of our own builders — a data block, not executable.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <h1>{doc.frontmatter.title}</h1>
      <MDXRemote source={doc.body} components={docsMdxComponents} options={docsMdxOptions()} />
    </DocsShell>
  );
}
