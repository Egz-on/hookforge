import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { DocNavContext } from "@/lib/content/manifest";
import type { DocNavEntry } from "@/lib/content/types";

import { DocsBreadcrumb } from "./docs-breadcrumb";

const PYTHON: DocNavEntry = {
  slug: "sdk/python",
  href: "/docs/sdk/python",
  navLabel: "Python",
  title: "Python SDK",
  description: "Python SDK description",
  section: "SDK Reference",
};

function nav(breadcrumb: readonly string[]): DocNavContext {
  return { entry: PYTHON, prev: null, next: null, breadcrumb };
}

describe("DocsBreadcrumb", () => {
  it("renders Docs, then the section, then the page label, in order", () => {
    render(<DocsBreadcrumb nav={nav(["SDK Reference", "Python"])} />);

    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(breadcrumb).toHaveTextContent(/Docs\s*\/\s*SDK Reference\s*\/\s*Python/);

    const items = within(breadcrumb).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["Docs", "SDK Reference", "Python"]);
  });

  it("links the Docs root crumb", () => {
    render(<DocsBreadcrumb nav={nav(["SDK Reference", "Python"])} />);

    expect(screen.getByRole("link", { name: "Docs" })).toHaveAttribute("href", "/docs");
  });

  it("marks only the last crumb as the current page", () => {
    render(<DocsBreadcrumb nav={nav(["SDK Reference", "Python"])} />);

    const items = screen.getAllByRole("listitem");
    const last = items.at(-1)!;
    expect(last).toHaveTextContent("Python");
    expect(last).toHaveAttribute("aria-current", "page");
    for (const item of items.slice(0, -1)) {
      expect(item).not.toHaveAttribute("aria-current");
    }
  });

  it("marks a lone crumb as the current page when the doc has no section", () => {
    render(<DocsBreadcrumb nav={nav(["Quickstart"])} />);

    const items = screen.getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["Docs", "Quickstart"]);
    expect(items.at(-1)).toHaveAttribute("aria-current", "page");
    expect(items[0]).not.toHaveAttribute("aria-current");
  });
});
