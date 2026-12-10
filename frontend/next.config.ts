import type { NextConfig } from "next";

// Local development uses the same API as the session route handlers. Production
// images can opt into the proxy explicitly at build time.
const proxyUrl =
  process.env.HOOKFORGE_PROXY_URL ||
  (process.env.NODE_ENV === "development"
    ? process.env.HOOKFORGE_API_URL || "http://127.0.0.1:8000"
    : undefined);

/**
 * `/lab`, the primitives lab, is a development surface and stays out of
 * production builds.
 *
 * Its route file is `app/(console)/lab/page.lab.tsx`, and Next only treats a
 * `page.lab.tsx` as a route when `lab.tsx` is one of the page extensions. That
 * is always true under `next dev`. A production build gets it only with
 * `HOOKFORGE_ENABLE_LAB=1`, which the Playwright web server sets because the
 * axe sweep and the motion specs point at `/lab`.
 *
 * Everywhere else (Vercel, the Docker image, CI's build-and-scan job) the route
 * does not exist. Nothing imports its demo fixtures, so they never reach a
 * bundle; one of them deliberately looks like a signing secret.
 */
const labEnabled =
  process.env.NODE_ENV === "development" || process.env.HOOKFORGE_ENABLE_LAB === "1";
const DEFAULT_PAGE_EXTENSIONS = ["tsx", "ts", "jsx", "js"];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  pageExtensions: labEnabled ? ["lab.tsx", ...DEFAULT_PAGE_EXTENSIONS] : DEFAULT_PAGE_EXTENSIONS,
  ...(proxyUrl
    ? {
        async rewrites() {
          const upstream = proxyUrl.replace(/\/+$/, "");
          return [
            { source: "/api/v1/:path*", destination: `${upstream}/api/v1/:path*` },
            { source: "/ws/deliveries", destination: `${upstream}/ws/deliveries` },
          ];
        },
      }
    : null),
  ...(process.env.HOOKFORGE_BUILD_CPUS
    ? { experimental: { cpus: Number(process.env.HOOKFORGE_BUILD_CPUS) } }
    : null),
  /**
   * `typedRoutes` stays off, and Phase 2 added a second reason rather than
   * removing the first.
   *
   * The original one still stands: the marketing nav points at `/docs` and
   * `/sdks`, which land in Phase 5. The new one is deliberate and will not go
   * away on its own — `components/shell/nav-items.tsx` links to `/endpoints`,
   * `/deliveries`, `/analytics` and `/settings` so the shell is built and
   * reviewed against its real navigation, and those four routes are Phase 3.
   * Turning typed routes on today would fail the build on links we chose to
   * write early. It goes on when the last of them exists.
   */

  /**
   * The Docker half of faza6's "build once → Vercel or a static image".
   *
   * `standalone` makes `next build` emit a self-contained server
   * (`.next/standalone/server.js` + pruned `node_modules`), which is what the
   * `Dockerfile` copies — a runtime image that needs no `npm ci` and ships no
   * devDependencies.
   *
   * Env-gated rather than unconditional, because `next start` — which the
   * Playwright webServer and `npm start` both use — does not serve a
   * standalone build (Next tells you to run `node server.js` instead). The
   * flag is a fact about *where this build will run*, so it is spelled as
   * one: the Dockerfile sets it, every other build path keeps the default
   * output and keeps `next start` working. Vercel ignores the flag either
   * way, so the two deploy targets cannot drift.
   */
  ...(process.env.BUILD_STANDALONE === "1" ? { output: "standalone" as const } : null),
};

export default nextConfig;
