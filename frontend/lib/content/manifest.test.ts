import { describe, expect, it } from "vitest";

import { buildManifest, docHref, resolveDocNav } from "./manifest";

/**
 * The manifest against the *real* content set — these tests pin the published
 * nav (order, grouping, hrefs, pager, breadcrumb) so an authoring change in
 * `content/docs` that reshuffles the spine fails loudly here rather than
 * silently reordering the sidebar.
 */

const EXPECTED_SLUGS = [
  "",
  "quickstart",
  "api-reference",
  "sdk-python",
  "sdk-javascript",
  "integrations",
  "webhook-security",
  "security-audit",
  "self-hosting",
  "deployment-ubuntu",
] as const;

describe("docHref", () => {
  it("maps the index slug to /docs and named slugs beneath it", () => {
    expect(docHref("")).toBe("/docs");
    expect(docHref("quickstart")).toBe("/docs/quickstart");
  });
});

describe("buildManifest", () => {
  it("orders docs by frontmatter order", () => {
    const manifest = buildManifest();

    expect(manifest.docs.map((doc) => doc.slug)).toEqual([...EXPECTED_SLUGS]);
  });

  it("precomputes each entry's href from its slug", () => {
    const manifest = buildManifest();

    for (const doc of manifest.docs) {
      expect(doc.href).toBe(docHref(doc.slug));
    }
  });

  it("folds exactly one labelled group — SDK Reference — and leaves the rest flat", () => {
    const manifest = buildManifest();

    const labelled = manifest.groups.filter((group) => group.label !== null);
    expect(labelled).toHaveLength(1);
    expect(labelled[0]!.label).toBe("SDK Reference");
    expect(labelled[0]!.docs.map((doc) => doc.slug)).toEqual(["sdk-python", "sdk-javascript"]);

    for (const group of manifest.groups) {
      if (group.label === null) {
        for (const doc of group.docs) {
          expect(doc.section).toBeNull();
        }
      }
    }
  });

  it("preserves the docs order when the groups are flattened back out", () => {
    const manifest = buildManifest();

    const flattened = manifest.groups.flatMap((group) => group.docs);
    expect(flattened).toEqual(manifest.docs);
  });
});

describe("resolveDocNav", () => {
  const manifest = buildManifest();

  it("gives the index page no prev and quickstart as next", () => {
    const nav = resolveDocNav(manifest, "");

    expect(nav).not.toBeNull();
    expect(nav!.prev).toBeNull();
    expect(nav!.next?.slug).toBe("quickstart");
  });

  it("gives the last page (deployment-ubuntu) no next", () => {
    const nav = resolveDocNav(manifest, "deployment-ubuntu");

    expect(nav).not.toBeNull();
    expect(nav!.next).toBeNull();
  });

  it("pages sdk-javascript back to sdk-python", () => {
    const nav = resolveDocNav(manifest, "sdk-javascript");

    expect(nav).not.toBeNull();
    expect(nav!.prev?.slug).toBe("sdk-python");
  });

  it("builds a sectioned breadcrumb for grouped docs", () => {
    const nav = resolveDocNav(manifest, "sdk-python");

    expect(nav).not.toBeNull();
    expect(nav!.breadcrumb).toEqual(["SDK Reference", "Python"]);
  });

  it("resolves an unknown slug to null", () => {
    expect(resolveDocNav(manifest, "no-such-doc")).toBeNull();
  });
});
