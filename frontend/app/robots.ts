import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/seo/metadata";

/**
 * The indexable surface is marketing + docs + SDK pages. Everything behind the
 * session gate — plus the auth screens, the dev-only lab, and the BFF routes —
 * is disallowed here and additionally marked noindex by the app layout; robots
 * directives are advice, not access control (that is `proxy.ts`'s job).
 */
const PRIVATE_PATHS = [
  "/dashboard",
  "/endpoints",
  "/deliveries",
  "/analytics",
  "/alerts",
  "/settings",
  "/login",
  "/register",
  "/lab",
  "/api/",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: PRIVATE_PATHS,
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
