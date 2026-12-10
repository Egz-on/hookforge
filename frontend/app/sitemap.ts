import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/seo/metadata";
import { allRoutes } from "@/lib/seo/routes";

/**
 * Marketing + docs, enumerated from the same route list the tests hold
 * `generateStaticParams` against — the sitemap cannot claim a page the build
 * did not render. Regenerated at build; the dashboard never appears here.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return allRoutes().map((path) => ({
    url: `${SITE_URL}${path === "/" ? "" : path}`,
    changeFrequency: "weekly",
    priority: path === "/" ? 1 : 0.7,
  }));
}
