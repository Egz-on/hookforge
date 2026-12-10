import { getDoc } from "@/lib/content/loader";
import { ogImage, OG_SIZE } from "@/lib/seo/og";

/** The docs landing page's OG card, from `index.mdx`'s frontmatter. */
export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "Hookforge documentation";

export default async function Image() {
  const doc = getDoc("");

  return ogImage({
    eyebrow: "Docs",
    title: doc?.frontmatter.title ?? "Documentation",
    description: doc?.frontmatter.description,
  });
}
