import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_PACKAGE_MANAGER,
  INSTALL_RECIPES,
  PACKAGE_MANAGER_STORAGE_KEY,
} from "@/lib/marketing/install-commands";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

const PIP_COMMAND = INSTALL_RECIPES.pip.command;
const NPM_COMMAND = INSTALL_RECIPES.npm.command;

let CommandStrip: typeof import("./command-strip").CommandStrip;

beforeEach(async () => {
  /**
   * `use-persisted-preference` keeps a module-scoped override for storage that
   * refuses writes — deliberately, so a denied write still changes the session.
   * The denied-write test below sets one, and only a fresh module drops it;
   * `react` and friends are externalised, so this does not fork React.
   * (`localStorage` itself is cleared by `tests/setup.ts`.)
   */
  vi.resetModules();
  ({ CommandStrip } = await import("./command-strip"));
});

function tab(name: string) {
  return screen.getByRole("tab", { name });
}

/** Private mode: reads work, writes throw. */
function denyStorageWrites() {
  const working = globalThis.localStorage;
  const setItem = vi.fn(() => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  });

  Object.defineProperty(globalThis, "localStorage", {
    value: { ...working, getItem: () => null, setItem },
    configurable: true,
  });

  return {
    setItem,
    restore: () =>
      Object.defineProperty(globalThis, "localStorage", { value: working, configurable: true }),
  };
}

describe("CommandStrip", () => {
  it("exposes a labelled tablist with the default manager selected", () => {
    render(<CommandStrip />);

    expect(screen.getByRole("tablist", { name: "Package manager" })).toBeInTheDocument();
    expect(tab(DEFAULT_PACKAGE_MANAGER)).toHaveAttribute("aria-selected", "true");
    expect(tab("npm")).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel")).toHaveTextContent(PIP_COMMAND);
  });

  it("points the panel at the tab that selected it", async () => {
    const user = userEvent.setup();
    render(<CommandStrip />);

    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", tab("pip").id);

    await user.click(tab("npm"));

    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", tab("npm").id);
  });

  /** Roving tabindex: one Tab stop for the whole list, arrows move inside it. */
  it("keeps only the selected tab in the tab order", async () => {
    const user = userEvent.setup();
    render(<CommandStrip />);

    expect(tab("pip")).toHaveAttribute("tabindex", "0");
    expect(tab("npm")).toHaveAttribute("tabindex", "-1");

    await user.click(tab("npm"));

    expect(tab("npm")).toHaveAttribute("tabindex", "0");
    expect(tab("pip")).toHaveAttribute("tabindex", "-1");
  });

  it("moves selection and focus with the arrow keys, wrapping at both ends", async () => {
    const user = userEvent.setup();
    render(<CommandStrip />);

    await user.tab();
    expect(tab("pip")).toHaveFocus();

    await user.keyboard("{ArrowRight}");
    expect(tab("npm")).toHaveFocus();
    expect(tab("npm")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent(NPM_COMMAND);

    // Past the end and back round to the start.
    await user.keyboard("{ArrowRight}");
    expect(tab("pip")).toHaveFocus();
    expect(tab("pip")).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowLeft}");
    expect(tab("npm")).toHaveFocus();
    expect(tab("npm")).toHaveAttribute("aria-selected", "true");
  });

  it("jumps to the first and last tab with Home and End", async () => {
    const user = userEvent.setup();
    render(<CommandStrip />);

    await user.tab();
    await user.keyboard("{End}");
    expect(tab("npm")).toHaveFocus();
    expect(tab("npm")).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{Home}");
    expect(tab("pip")).toHaveFocus();
    expect(tab("pip")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent(PIP_COMMAND);
  });

  it("leaves other keys to the browser", async () => {
    const user = userEvent.setup();
    render(<CommandStrip />);

    await user.tab();
    await user.keyboard("{ArrowDown}");

    expect(tab("pip")).toHaveAttribute("aria-selected", "true");
  });

  it("persists the choice so a Python developer is not shown npm on every visit", async () => {
    const user = userEvent.setup();
    render(<CommandStrip />);

    await user.click(tab("npm"));

    expect(localStorage.getItem(PACKAGE_MANAGER_STORAGE_KEY)).toBe("npm");
  });

  it("restores a stored choice on the first render, with no flicker through the default", () => {
    localStorage.setItem(PACKAGE_MANAGER_STORAGE_KEY, "npm");

    render(<CommandStrip />);

    expect(tab("npm")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent(NPM_COMMAND);
  });

  it("ignores a stored value that is no longer a package manager", () => {
    localStorage.setItem(PACKAGE_MANAGER_STORAGE_KEY, "yarn");

    render(<CommandStrip />);

    expect(tab(DEFAULT_PACKAGE_MANAGER)).toHaveAttribute("aria-selected", "true");
  });

  /**
   * Private mode and cookie-blocking extensions make `setItem` throw. The write
   * is allowed to fail; the control is not.
   */
  it("still switches when localStorage refuses the write", async () => {
    const user = userEvent.setup();
    const storage = denyStorageWrites();

    try {
      render(<CommandStrip />);
      await user.click(tab("npm"));

      expect(storage.setItem).toHaveBeenCalledWith(PACKAGE_MANAGER_STORAGE_KEY, "npm");
      expect(tab("npm")).toHaveAttribute("aria-selected", "true");
      expect(screen.getByRole("tabpanel")).toHaveTextContent(NPM_COMMAND);
    } finally {
      storage.restore();
    }
  });

  /**
   * The strip is an island: the command is the one thing on the landing page
   * that must survive a failed hydration, so it has to be in the HTML rather
   * than written by the click handler.
   */
  it("renders the command server-side, so it is readable and selectable without JavaScript", () => {
    const html = renderToStaticMarkup(<CommandStrip />);

    expect(html).toContain(PIP_COMMAND);
    expect(html).toContain(INSTALL_RECIPES[DEFAULT_PACKAGE_MANAGER].output[0]?.text);
    expect(html).toContain('role="tablist"');
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = render(<CommandStrip />);

    await expectNoAxeViolations(container);
    restore();
  });

  /** The Phase 5 fixed-recipe variant: one command, no tabs, no persistence. */
  describe("with a fixed recipe", () => {
    const RECIPE = {
      command: "docker compose --env-file .env up -d",
      output: [{ text: "✔ Container hookforge-app  Started", tone: "success" as const }],
    };

    it("renders the recipe with no tablist and no tabpanel semantics", () => {
      render(<CommandStrip recipe={RECIPE} title="hookforge — self-host" />);

      expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
      expect(screen.queryByRole("tabpanel")).not.toBeInTheDocument();
      expect(screen.getByText(RECIPE.command)).toBeInTheDocument();
      expect(screen.getByText("hookforge — self-host")).toBeInTheDocument();
      // The output aligns columns with double spaces, which the testing-library
      // matcher normalizes away — match on a fragment instead.
      expect(screen.getByText(/Container hookforge-app/)).toBeInTheDocument();
    });

    it("ignores the stored package-manager preference", () => {
      localStorage.setItem(PACKAGE_MANAGER_STORAGE_KEY, "npm");

      render(<CommandStrip recipe={RECIPE} />);

      expect(screen.getByText(RECIPE.command)).toBeInTheDocument();
      expect(screen.queryByText(NPM_COMMAND)).not.toBeInTheDocument();
    });

    it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
      const restore = withTheme(theme);
      const { container } = render(<CommandStrip recipe={RECIPE} />);

      await expectNoAxeViolations(container);
      restore();
    });
  });
});
