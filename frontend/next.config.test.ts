import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("HOOKFORGE_PROXY_URL", "");
  vi.stubEnv("HOOKFORGE_API_URL", "");
  vi.stubEnv("HOOKFORGE_ENABLE_LAB", "");
});

afterEach(() => vi.unstubAllEnvs());

async function rewrites() {
  const config = (await import("./next.config")).default;
  return config.rewrites ? config.rewrites() : [];
}

function expectedRoutes(upstream: string) {
  return [
    { source: "/api/v1/:path*", destination: `${upstream}/api/v1/:path*` },
    { source: "/ws/deliveries", destination: `${upstream}/ws/deliveries` },
  ];
}

describe("API proxy configuration", () => {
  it("connects default local development to the live API and delivery stream", async () => {
    vi.stubEnv("NODE_ENV", "development");

    expect(await rewrites()).toEqual(expectedRoutes("http://127.0.0.1:8000"));
  });

  it("uses the session API origin inside Docker or a custom development environment", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("HOOKFORGE_API_URL", "http://app:8000/");

    expect(await rewrites()).toEqual(expectedRoutes("http://app:8000"));
  });

  it.each(["development", "production"])("honours the explicit proxy in %s", async (mode) => {
    vi.stubEnv("NODE_ENV", mode);
    vi.stubEnv("HOOKFORGE_API_URL", "http://auth:8000");
    vi.stubEnv("HOOKFORGE_PROXY_URL", "http://data:8000/");

    expect(await rewrites()).toEqual(expectedRoutes("http://data:8000"));
  });

  it("keeps production routing opt-in", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("HOOKFORGE_API_URL", "http://auth:8000");

    expect(await rewrites()).toEqual([]);
  });
});

describe("development-only /lab route", () => {
  async function pageExtensions() {
    return (await import("./next.config")).default.pageExtensions;
  }

  it("is a route file only under the gated `lab.tsx` extension", () => {
    const lab = resolve(process.cwd(), "app", "(console)", "lab");

    expect(existsSync(join(lab, "page.lab.tsx"))).toBe(true);
    for (const extension of ["tsx", "ts", "jsx", "js"]) {
      expect(existsSync(join(lab, `page.${extension}`))).toBe(false);
    }
  });

  it("is left out of production builds", async () => {
    vi.stubEnv("NODE_ENV", "production");

    expect(await pageExtensions()).not.toContain("lab.tsx");
  });

  it("is served by the development server", async () => {
    vi.stubEnv("NODE_ENV", "development");

    expect(await pageExtensions()).toContain("lab.tsx");
  });

  it("is built into a production build only on explicit opt-in (the e2e server)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("HOOKFORGE_ENABLE_LAB", "1");

    expect(await pageExtensions()).toContain("lab.tsx");
  });
});
