import { describe, expect, it } from "vitest";

import { breadcrumbs, organization, softwareApp, techArticle } from "./jsonld";
import { SITE_NAME, SITE_URL } from "./metadata";

/**
 * The builders' contract (stated in `jsonld.ts`): valid schema.org shapes with
 * the required keys, and never an `undefined` anywhere — `JSON.stringify`
 * would silently drop those, so a miss here is invisible in production.
 */

/** Walk the value and return the paths of every `undefined` found. */
function undefinedPaths(value: unknown, path = "$"): string[] {
  if (value === undefined) return [path];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => undefinedPaths(item, `${path}[${index}]`));
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, nested]) =>
      undefinedPaths(nested, `${path}.${key}`),
    );
  }
  return [];
}

function expectNoUndefined(value: unknown): void {
  expect(undefinedPaths(value)).toEqual([]);
}

describe("organization", () => {
  it("emits the required schema.org keys with no undefined values", () => {
    const jsonLd = organization();

    expect(jsonLd["@context"]).toBe("https://schema.org");
    expect(jsonLd["@type"]).toBe("Organization");
    expect(jsonLd.name).toBe(SITE_NAME);
    expect(jsonLd.url).toBe(SITE_URL);
    expectNoUndefined(jsonLd);
  });
});

describe("softwareApp", () => {
  it("emits a SoftwareApplication carrying the given description, with no undefined values", () => {
    const jsonLd = softwareApp("Self-hosted webhook delivery.");

    expect(jsonLd["@context"]).toBe("https://schema.org");
    expect(jsonLd["@type"]).toBe("SoftwareApplication");
    expect(jsonLd.name).toBe(SITE_NAME);
    expect(jsonLd.description).toBe("Self-hosted webhook delivery.");
    expect(jsonLd.offers).toMatchObject({ "@type": "Offer", price: "0", priceCurrency: "USD" });
    expectNoUndefined(jsonLd);
  });
});

describe("techArticle", () => {
  it("emits a TechArticle with the path resolved against the site URL, no undefined values", () => {
    const jsonLd = techArticle({
      title: "Quick Start",
      description: "Five minutes to a verified webhook.",
      path: "/docs/quickstart",
    });

    expect(jsonLd["@context"]).toBe("https://schema.org");
    expect(jsonLd["@type"]).toBe("TechArticle");
    expect(jsonLd.headline).toBe("Quick Start");
    expect(jsonLd.description).toBe("Five minutes to a verified webhook.");
    expect(jsonLd.url).toBe(`${SITE_URL}/docs/quickstart`);
    expect(jsonLd.author).toMatchObject({ "@type": "Organization", name: SITE_NAME });
    expectNoUndefined(jsonLd);
  });
});

describe("breadcrumbs", () => {
  it("numbers ListItems from 1 with name and absolute item URLs", () => {
    const jsonLd = breadcrumbs([
      { name: "Docs", path: "/docs" },
      { name: "Quick Start", path: "/docs/quickstart" },
    ]);

    expect(jsonLd["@context"]).toBe("https://schema.org");
    expect(jsonLd["@type"]).toBe("BreadcrumbList");
    expect(jsonLd.itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "Docs", item: `${SITE_URL}/docs` },
      {
        "@type": "ListItem",
        position: 2,
        name: "Quick Start",
        item: `${SITE_URL}/docs/quickstart`,
      },
    ]);
    expectNoUndefined(jsonLd);
  });

  it("omits the item key entirely for a trailing crumb without a path", () => {
    const jsonLd = breadcrumbs([{ name: "Docs", path: "/docs" }, { name: "SDK Reference" }]);

    const items = jsonLd.itemListElement as Record<string, unknown>[];
    const trailing = items.at(-1)!;
    expect(trailing).toEqual({ "@type": "ListItem", position: 2, name: "SDK Reference" });
    expect("item" in trailing).toBe(false);
    expectNoUndefined(jsonLd);
  });
});
