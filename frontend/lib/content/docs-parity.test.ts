import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { buildManifest } from "./manifest";

/**
 * Structure parity with the MkDocs site (decision #5): the MDX set must match
 * `mkdocs.yml`'s `nav` — same pages, same order, same labels, same one nested
 * section — minus nothing, because `exclude_docs` already keeps the internal
 * phase docs out of the nav. This is the mitigation for the "two copies" cost
 * of re-authoring: drift between the published site and this one fails CI.
 */

interface NavItem {
  label: string;
  file: string | null;
  section: string | null;
}

/**
 * A tiny parser for the one YAML shape `nav:` actually uses — flat items and
 * one level of nesting. A YAML dependency for twelve lines would be the
 * heavier way to be exactly as correct.
 */
function parseNav(yaml: string): NavItem[] {
  const lines = yaml.split("\n");
  const start = lines.findIndex((line) => line === "nav:");
  expect(start, "mkdocs.yml has a top-level nav key").toBeGreaterThan(-1);

  const items: NavItem[] = [];
  let section: string | null = null;

  for (const line of lines.slice(start + 1)) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    // The nav block ends at the next top-level key.
    if (/^\S/.test(line)) break;

    const match = /^(\s*)- ([^:]+):\s*(\S+\.md)?\s*$/.exec(line);
    expect(match, `nav line parses: ${line}`).not.toBeNull();
    const [, indent, label, file] = match!;

    if (!file) {
      // A group header ("SDK Reference:") — children follow, deeper-indented.
      section = label!;
      continue;
    }
    if (indent!.length <= 2) section = null;
    items.push({ label: label!, file: file, section });
  }

  return items;
}

const NAV = parseNav(readFileSync(resolve(process.cwd(), "..", "mkdocs.yml"), "utf8"));

describe("docs structure parity with mkdocs.yml", () => {
  it("the nav parsed into the expected shape", () => {
    expect(NAV.length).toBeGreaterThanOrEqual(8);
    expect(NAV[0]).toEqual({ label: "Home", file: "index.md", section: null });
  });

  it("every nav page exists as MDX, in nav order, under the same label", () => {
    const manifest = buildManifest();

    const fromNav = NAV.map((item) => ({
      label: item.label,
      slug: item.file === "index.md" ? "" : item.file!.replace(/\.md$/, ""),
      section: item.section,
    }));
    const fromManifest = manifest.docs.map((doc) => ({
      label: doc.navLabel,
      slug: doc.slug,
      section: doc.section,
    }));

    expect(fromManifest).toEqual(fromNav);
  });
});
