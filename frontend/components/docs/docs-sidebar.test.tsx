import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { DocNavEntry, DocsManifest } from "@/lib/content/types";

import { DocsSidebar } from "./docs-sidebar";

function doc(slug: string, navLabel: string, section: string | null = null): DocNavEntry {
  return {
    slug,
    href: slug === "" ? "/docs" : `/docs/${slug}`,
    navLabel,
    title: navLabel,
    description: `${navLabel} description`,
    section,
  };
}

const HOME = doc("", "Home");
const QUICKSTART = doc("quickstart", "Quickstart");
const PYTHON = doc("sdk/python", "Python", "SDK Reference");
const TYPESCRIPT = doc("sdk/typescript", "TypeScript", "SDK Reference");

const MANIFEST: DocsManifest = {
  docs: [HOME, QUICKSTART, PYTHON, TYPESCRIPT],
  groups: [
    { label: null, docs: [HOME, QUICKSTART] },
    { label: "SDK Reference", docs: [PYTHON, TYPESCRIPT] },
  ],
};

describe("DocsSidebar", () => {
  it("renders the group label", () => {
    render(<DocsSidebar manifest={MANIFEST} activeSlug="" />);

    expect(screen.getByText("SDK Reference")).toBeInTheDocument();
  });

  it("renders every doc as a link with its href", () => {
    render(<DocsSidebar manifest={MANIFEST} activeSlug="" />);

    for (const entry of MANIFEST.docs) {
      expect(screen.getByRole("link", { name: entry.navLabel })).toHaveAttribute(
        "href",
        entry.href,
      );
    }
  });

  it("marks only the active slug's link with aria-current=page", () => {
    render(<DocsSidebar manifest={MANIFEST} activeSlug="sdk/python" />);

    expect(screen.getByRole("link", { name: "Python" })).toHaveAttribute("aria-current", "page");
    for (const entry of [HOME, QUICKSTART, TYPESCRIPT]) {
      expect(screen.getByRole("link", { name: entry.navLabel })).not.toHaveAttribute(
        "aria-current",
      );
    }
  });
});
