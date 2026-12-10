import { expect, test } from "@playwright/test";

/**
 * The discoverability surface: sitemap, robots, the web manifest, generated OG
 * images, and the structured data — each served with the right content type
 * and agreeing with the rendered route set.
 */

test("/sitemap.xml lists the public routes and only them", async ({ request }) => {
  const response = await request.get("/sitemap.xml");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("xml");

  const body = await response.text();
  expect(body).toContain("/docs/quickstart");
  expect(body).toContain("/docs/security-audit");
  expect(body).toContain("/sdks/python");
  expect(body).toContain("/sdks/javascript");
  expect(body).not.toContain("/dashboard");
});

test("/robots.txt allows the site and disallows the console", async ({ request }) => {
  const response = await request.get("/robots.txt");
  expect(response.status()).toBe(200);

  const body = await response.text();
  expect(body).toContain("Allow: /");
  expect(body).toContain("Disallow: /dashboard");
  expect(body).toContain("Disallow: /login");
  expect(body).toContain("Sitemap:");
});

test("/manifest.webmanifest serves the PWA metadata", async ({ request }) => {
  const response = await request.get("/manifest.webmanifest");
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ name: "Hookforge" });
});

/** Resolve a page's og:image and fetch it — the route name carries a hash. */
async function ogImageResponds(page: import("@playwright/test").Page, path: string) {
  await page.goto(path);
  const url = await page.locator('meta[property="og:image"]').getAttribute("content");
  expect(url, `${path} carries an og:image`).toBeTruthy();

  // The meta URL is absolute against the production `metadataBase`
  // (hookforge.example.com), which does not resolve from CI — fetch the same
  // route on the server under test instead.
  const { pathname, search } = new URL(url!);
  const response = await page.request.get(`${pathname}${search}`);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("image/png");
}

test("the home and a docs page serve generated OG images", async ({ page }) => {
  await ogImageResponds(page, "/");
  await ogImageResponds(page, "/docs/quickstart");
});

test("structured data parses and carries the right types", async ({ page }) => {
  await page.goto("/");
  const home = await page.locator('script[type="application/ld+json"]').first().textContent();
  const homeTypes = (JSON.parse(home!) as { "@type": string }[]).map((entry) => entry["@type"]);
  expect(homeTypes).toContain("SoftwareApplication");
  expect(homeTypes).toContain("Organization");

  await page.goto("/docs/quickstart");
  const docs = await page.locator('script[type="application/ld+json"]').first().textContent();
  const docsTypes = (JSON.parse(docs!) as { "@type": string }[]).map((entry) => entry["@type"]);
  expect(docsTypes).toContain("TechArticle");
  expect(docsTypes).toContain("BreadcrumbList");
});

test("docs pages carry canonical URLs and the noindex surface does not leak", async ({ page }) => {
  await page.goto("/docs/quickstart");
  const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
  expect(canonical).toContain("/docs/quickstart");

  await page.goto("/login");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});
