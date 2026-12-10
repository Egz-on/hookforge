import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { DocNavContext } from "@/lib/content/manifest";
import type { DocNavEntry } from "@/lib/content/types";

import { DocsPager } from "./docs-pager";

function doc(slug: string, navLabel: string, section: string | null = null): DocNavEntry {
  return {
    slug,
    href: `/docs/${slug}`,
    navLabel,
    title: navLabel,
    description: `${navLabel} description`,
    section,
  };
}

const QUICKSTART = doc("quickstart", "Quickstart");
const DELIVERIES = doc("deliveries", "Deliveries");
const RETRIES = doc("retries", "Retries");

function nav(prev: DocNavEntry | null, next: DocNavEntry | null): DocNavContext {
  return { entry: DELIVERIES, prev, next, breadcrumb: [DELIVERIES.navLabel] };
}

describe("DocsPager", () => {
  it("shows both neighbours with their labels and rel attributes", () => {
    render(<DocsPager nav={nav(QUICKSTART, RETRIES)} />);

    const prev = screen.getByRole("link", { name: /Quickstart/ });
    expect(prev).toHaveAttribute("href", "/docs/quickstart");
    expect(prev).toHaveAttribute("rel", "prev");
    expect(prev).toHaveTextContent("PREVIOUS");

    const next = screen.getByRole("link", { name: /Retries/ });
    expect(next).toHaveAttribute("href", "/docs/retries");
    expect(next).toHaveAttribute("rel", "next");
    expect(next).toHaveTextContent("NEXT");
  });

  it("hides the previous side on the first page", () => {
    render(<DocsPager nav={nav(null, RETRIES)} />);

    expect(screen.queryByText(/PREVIOUS/)).not.toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: /Retries/ })).toHaveAttribute("rel", "next");
  });

  it("hides the next side on the last page", () => {
    render(<DocsPager nav={nav(QUICKSTART, null)} />);

    expect(screen.queryByText(/NEXT/)).not.toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: /Quickstart/ })).toHaveAttribute("rel", "prev");
  });

  it("renders nothing when the doc has no neighbours", () => {
    const { container } = render(<DocsPager nav={nav(null, null)} />);

    expect(container).toBeEmptyDOMElement();
  });
});
