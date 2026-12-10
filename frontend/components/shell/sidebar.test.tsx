import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { NAV_ITEMS } from "./nav-items";
import { Sidebar, type SidebarProps } from "./sidebar";

function renderSidebar(props: Partial<SidebarProps> = {}) {
  return render(
    <Sidebar
      items={NAV_ITEMS}
      collapsed={false}
      onToggleCollapsed={() => {}}
      currentPath="/endpoints"
      {...props}
    />,
  );
}

describe("Sidebar", () => {
  it("is a named navigation landmark", () => {
    renderSidebar();

    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
  });

  it("marks the item for the current path with aria-current", () => {
    renderSidebar({ currentPath: "/deliveries" });

    expect(screen.getByRole("link", { name: "Deliveries" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Endpoints" })).not.toHaveAttribute("aria-current");
  });

  it("keeps the section current on a detail route beneath it", () => {
    renderSidebar({ currentPath: "/deliveries/dlv_9f2c41" });

    expect(screen.getByRole("link", { name: "Deliveries" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  /** `/endpoints-archive` shares a prefix with `/endpoints` and is a different section. */
  it("does not match a sibling route that merely shares a prefix", () => {
    renderSidebar({ currentPath: "/endpoints-archive" });

    expect(screen.getByRole("link", { name: "Endpoints" })).not.toHaveAttribute("aria-current");
  });

  it("keeps every item reachable by name when collapsed", () => {
    renderSidebar({ collapsed: true });

    for (const item of NAV_ITEMS) {
      const link = screen.getByRole("link", { name: item.label });
      expect(link).toHaveAttribute("href", item.href);
      // The hover tooltip is the label a sighted mouse user gets once the text
      // is gone; it is dropped again when the words are back on screen.
      expect(link).toHaveAttribute("title", item.label);
    }
  });

  it("drops the tooltip when the label is visible", () => {
    renderSidebar();

    expect(screen.getByRole("link", { name: "Analytics" })).not.toHaveAttribute("title");
  });

  /**
   * The narrow rail is CSS, so jsdom — which loads no stylesheet — cannot see it
   * happen. What is worth pinning is the choice underneath: the label is clipped
   * by `sr-only` and not removed by `hidden`, because it *is* the link's
   * accessible name. A future `max-md:hidden` would pass an eyeball test at
   * 375px and silently leave four unnamed links behind it.
   */
  it("keeps every accessible name when the labels are hidden below md", () => {
    renderSidebar();

    for (const item of NAV_ITEMS) {
      const link = screen.getByRole("link", { name: item.label });
      const label = screen.getByText(item.label);

      expect(link).toContainElement(label);
      expect(label).toHaveClass("max-md:sr-only");
      expect(label).not.toHaveAttribute("hidden");
    }
  });

  it("names the collapse toggle after what pressing it will do", async () => {
    const onToggleCollapsed = vi.fn();
    const user = userEvent.setup();
    const { rerender } = renderSidebar({ onToggleCollapsed });

    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);

    rerender(
      <Sidebar
        items={NAV_ITEMS}
        collapsed
        onToggleCollapsed={onToggleCollapsed}
        currentPath="/endpoints"
      />,
    );

    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  });

  it.each([false, true])("has no axe violations with collapsed=%s", async (collapsed) => {
    const { container } = renderSidebar({ collapsed });

    await expectNoAxeViolations(container);
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = renderSidebar();

    await expectNoAxeViolations(container);
    restore();
  });
});
