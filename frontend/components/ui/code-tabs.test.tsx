import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { CODE_TAB_STORAGE_KEY, CodeTab, CodeTabs } from "./code-tabs";

const PYTHON_SNIPPET = "pip install hookforge";
const JS_SNIPPET = "npm install hookforge";

function InstallTabs() {
  return (
    <CodeTabs>
      <CodeTab label="Python">{PYTHON_SNIPPET}</CodeTab>
      <CodeTab label="JavaScript">{JS_SNIPPET}</CodeTab>
    </CodeTabs>
  );
}

describe("CodeTabs", () => {
  it("renders one tab per CodeTab and shows the first panel by default", () => {
    render(<InstallTabs />);

    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(2);
    expect(screen.getByRole("tab", { name: "Python" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "JavaScript" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    expect(screen.getByRole("tabpanel")).toHaveTextContent(PYTHON_SNIPPET);
  });

  it("persists the chosen language so the whole docs surface can follow it", async () => {
    const user = userEvent.setup();
    render(<InstallTabs />);

    await user.click(screen.getByRole("tab", { name: "JavaScript" }));

    expect(localStorage.getItem(CODE_TAB_STORAGE_KEY)).toBe("JavaScript");
    expect(screen.getByRole("tabpanel")).toHaveTextContent(JS_SNIPPET);
  });

  /** MkDocs' `content.tabs.link`: pick "JavaScript" once, every group follows. */
  it("keeps a second group on the same screen in sync with the selection", async () => {
    const user = userEvent.setup();
    render(
      <>
        <InstallTabs />
        <InstallTabs />
      </>,
    );

    const [first, second] = screen.getAllByRole("tablist", { name: "Code language" });

    await user.click(within(first!).getByRole("tab", { name: "JavaScript" }));

    expect(within(second!).getByRole("tab", { name: "JavaScript" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const panels = screen.getAllByRole("tabpanel");
    expect(panels).toHaveLength(2);
    for (const panel of panels) {
      expect(panel).toHaveTextContent(JS_SNIPPET);
    }
  });

  it("restores a stored language on the first render", () => {
    localStorage.setItem(CODE_TAB_STORAGE_KEY, "JavaScript");

    render(<InstallTabs />);

    expect(screen.getByRole("tab", { name: "JavaScript" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tabpanel")).toHaveTextContent(JS_SNIPPET);
  });

  /** A curl-only group must not render zero panels when "Python" is stored. */
  it("falls back to its first tab when the stored value is not among its labels", () => {
    localStorage.setItem(CODE_TAB_STORAGE_KEY, "Ruby");

    render(<InstallTabs />);

    expect(screen.getByRole("tab", { name: "Python" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent(PYTHON_SNIPPET);
  });

  /** Radix owns the roving tabindex; this asserts it is actually wired up. */
  it("moves focus and selection with the arrow keys", async () => {
    const user = userEvent.setup();
    render(<InstallTabs />);

    await user.tab();
    expect(screen.getByRole("tab", { name: "Python" })).toHaveFocus();

    await user.keyboard("{ArrowRight}");

    const javascript = screen.getByRole("tab", { name: "JavaScript" });
    expect(javascript).toHaveFocus();
    expect(javascript).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent(JS_SNIPPET);

    await user.keyboard("{ArrowLeft}");

    expect(screen.getByRole("tab", { name: "Python" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Python" })).toHaveAttribute("aria-selected", "true");
  });

  it("renders nothing when it has no CodeTab children", () => {
    const { container } = render(<CodeTabs />);

    expect(container).toBeEmptyDOMElement();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<InstallTabs />);

    await expectNoAxeViolations(container);
    restore();
  });
});
