import type { Metadata } from "next";

import { buildManifest } from "@/lib/content/manifest";

import { DocPage, docMetadata } from "../doc-page";

/**
 * Every named doc, pre-rendered at build. The set is fixed by `content/docs`:
 * an unknown slug 404s rather than attempting a runtime render
 * (`dynamicParams = false`), which also guarantees the sitemap and the
 * rendered set cannot diverge.
 */
export const dynamic = "force-static";
export const dynamicParams = false;

interface DocsParams {
  slug: string;
}

export function generateStaticParams(): DocsParams[] {
  return buildManifest()
    .docs.filter((doc) => doc.slug !== "")
    .map((doc) => ({ slug: doc.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<DocsParams>;
}): Promise<Metadata> {
  return docMetadata((await params).slug);
}

export default async function DocsSlugPage({ params }: { params: Promise<DocsParams> }) {
  return <DocPage slug={(await params).slug} />;
}
