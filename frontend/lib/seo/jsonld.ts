import { SITE_NAME, SITE_URL } from "./metadata";

/**
 * Typed schema.org builders. Each returns a plain object ready for
 * `JSON.stringify` into a `<script type="application/ld+json">` — the script
 * is a data block, not executable, so the CSP script policy does not apply.
 * Builders never emit `undefined` values; `jsonld.test.ts` holds them to it.
 */

const CONTEXT = "https://schema.org";

export interface JsonLdObject {
  readonly "@context": typeof CONTEXT;
  readonly "@type": string;
  readonly [key: string]: unknown;
}

export function organization(): JsonLdObject {
  return {
    "@context": CONTEXT,
    "@type": "Organization",
    name: SITE_NAME,
    url: SITE_URL,
  };
}

/** The landing page: Hookforge as an installable developer application. */
export function softwareApp(description: string): JsonLdObject {
  return {
    "@context": CONTEXT,
    "@type": "SoftwareApplication",
    name: SITE_NAME,
    description,
    url: SITE_URL,
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Linux, macOS (self-hosted)",
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
  };
}

export interface TechArticleInput {
  title: string;
  description: string;
  /** Route path — resolved against SITE_URL here, once. */
  path: string;
}

export function techArticle({ title, description, path }: TechArticleInput): JsonLdObject {
  return {
    "@context": CONTEXT,
    "@type": "TechArticle",
    headline: title,
    description,
    url: `${SITE_URL}${path}`,
    author: {
      "@type": "Organization",
      name: SITE_NAME,
      url: SITE_URL,
    },
  };
}

export interface BreadcrumbItem {
  name: string;
  /** Route path; omitted for the trailing (current-page) crumb. */
  path?: string;
}

export function breadcrumbs(items: readonly BreadcrumbItem[]): JsonLdObject {
  return {
    "@context": CONTEXT,
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      ...(item.path !== undefined ? { item: `${SITE_URL}${item.path}` } : {}),
    })),
  };
}
