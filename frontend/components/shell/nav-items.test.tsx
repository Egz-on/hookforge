import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { NAV_ITEMS } from "./nav-items";
import { Sidebar } from "./sidebar";

describe("NAV_ITEMS", () => {
  it("is the five sections, in order — Alerts joined in Phase 4", () => {
    expect(NAV_ITEMS.map((item) => [item.href, item.label])).toEqual([
      ["/endpoints", "Endpoints"],
      ["/deliveries", "Deliveries"],
      ["/analytics", "Analytics"],
      ["/alerts", "Alerts"],
      ["/settings", "Settings"],
    ]);
  });

  it("points at absolute app paths", () => {
    for (const item of NAV_ITEMS) {
      expect(item.href.startsWith("/")).toBe(true);
    }
  });

  /**
   * The sidebar hides these behind its own wrapper, but the same icons go to the
   * command palette and to future breadcrumbs, which owe them nothing — a glyph
   * that reaches the accessibility tree names its link twice over.
   */
  it("ships glyphs that are hidden from assistive technology", () => {
    for (const item of NAV_ITEMS) {
      const { container, unmount } = render(<>{item.icon}</>);
      expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
      unmount();
    }
  });

  it("renders one link per section in the sidebar", () => {
    render(
      <Sidebar
        items={NAV_ITEMS}
        collapsed={false}
        onToggleCollapsed={() => {}}
        currentPath="/dashboard"
      />,
    );

    expect(screen.getAllByRole("link")).toHaveLength(NAV_ITEMS.length);
  });
});
