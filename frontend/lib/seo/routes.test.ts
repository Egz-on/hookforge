import { describe, expect, it } from "vitest";

import { generateStaticParams } from "@/app/(marketing)/docs/[slug]/page";
import { buildManifest, docHref } from "@/lib/content/manifest";

import { allRoutes } from "./routes";

/**
 * `allRoutes()` is the single public-route enumeration (sitemap + tests).
 * These tests hold it to the real content set and to the docs page's
 * `generateStaticParams`, so the sitemap and the pre-rendered set cannot
 * diverge.
 */

describe("allRoutes", () => {
  it("returns the marketing routes plus every docs route from the manifest", () => {
    const routes = allRoutes();

    expect(routes).toEqual([
      "/",
      "/sdks/python",
      "/sdks/javascript",
      "/docs",
      "/docs/quickstart",
      "/docs/api-reference",
      "/docs/sdk-python",
      "/docs/sdk-javascript",
      "/docs/integrations",
      "/docs/webhook-security",
      "/docs/security-audit",
      "/docs/self-hosting",
      "/docs/deployment-ubuntu",
    ]);
  });

  it("contains a route for every manifest doc and no duplicates", () => {
    const routes = allRoutes();

    expect(new Set(routes).size).toBe(routes.length);
    for (const doc of buildManifest().docs) {
      expect(routes).toContain(doc.href);
    }
  });

  it("matches the docs page's generateStaticParams exactly", () => {
    const docsRoutes = allRoutes().filter(
      (route) => route === "/docs" || route.startsWith("/docs/"),
    );

    const prerendered = ["/docs", ...generateStaticParams().map(({ slug }) => docHref(slug))];
    expect(docsRoutes).toEqual(prerendered);
  });
});
