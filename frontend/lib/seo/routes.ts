import { buildManifest } from "@/lib/content/manifest";
import { SDK_LANGS } from "@/lib/marketing/sdk-content";

/**
 * The canonical public-route list — one enumeration shared by `app/sitemap.ts`
 * and the tests that hold `generateStaticParams` to the same set. Reads the
 * docs manifest (fs), so: build/server/test only, never from a client island.
 */
export function allRoutes(): string[] {
  const marketing = ["/", ...SDK_LANGS.map((lang) => `/sdks/${lang}`)];
  const docs = buildManifest().docs.map((doc) => doc.href);
  return [...marketing, ...docs];
}
