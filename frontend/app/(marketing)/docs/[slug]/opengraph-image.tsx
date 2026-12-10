import { getDoc } from "@/lib/content/loader";
import { ogImage, OG_SIZE } from "@/lib/seo/og";

/**
 * Per-docs OG card, rendered at build from the same frontmatter the page
 * title uses. Slug enumeration is inherited from the page's
 * `generateStaticParams`; an unknown slug never reaches here
 * (`dynamicParams = false`).
 */
export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "Hookforge documentation";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const doc = getDoc((await params).slug);

  return ogImage({
    eyebrow: doc?.frontmatter.section ?? "Docs",
    title: doc?.frontmatter.title ?? "Documentation",
    description: doc?.frontmatter.description,
  });
}
