import type { Metadata } from "next";

/**
 * SEO as code (decision #10): every public route derives its metadata from
 * this one factory, so the title template, canonical shape, and OG defaults
 * cannot drift apart route by route. The dashboard stays out of the index —
 * `app/robots.ts` disallows it and `app/(app)/layout.tsx` marks it noindex.
 */

/** Overridable per deploy; the fallback matches `mkdocs.yml`'s `site_url` host. */
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://hookforge.example.com";

export const SITE_NAME = "Hookforge";

export interface BuildMetadataInput {
  title: string;
  description: string;
  /** Route path ("/", "/docs/quickstart") — becomes the canonical URL. */
  path: string;
  /** `article` for docs pages, `website` for everything else. */
  ogType?: "website" | "article";
}

export function buildMetadata({
  title,
  description,
  path,
  ogType = "website",
}: BuildMetadataInput): Metadata {
  return {
    metadataBase: new URL(SITE_URL),
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title,
      description,
      url: path,
      siteName: SITE_NAME,
      type: ogType,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}
