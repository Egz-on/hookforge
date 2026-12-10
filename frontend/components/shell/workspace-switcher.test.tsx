import type { RunOptions } from "axe-core";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { WorkspaceSummary } from "@/lib/domain/session";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { WorkspaceSwitcher, type WorkspaceSwitcherProps } from "./workspace-switcher";

const ACME: WorkspaceSummary = { id: "ws_7c1e", name: "Analytical Engine", role: "owner" };
const OTHER: WorkspaceSummary = { id: "ws_9b20", name: "Signal Room", role: "member" };

/** See `components/ui/dropdown-menu.test.tsx` — portalled surfaces sit outside every landmark. */
const OVERLAY_AXE: RunOptions = {
  rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
};

function renderSwitcher(props: Partial<WorkspaceSwitcherProps> = {}) {
  return render(
    <WorkspaceSwitcher
      current={ACME}
      workspaces={[ACME]}
      onSelect={() => {}}
      onAdd={() => {}}
      {...props}
    />,
  );
}

async function openMenu(
  user: ReturnType<typeof userEvent.setup>,
  name = `Workspace: ${ACME.name}`,
) {
  const trigger = screen.getByRole("button", { name });
  await user.click(trigger);
  expect(await screen.findByRole("menu")).toBeInTheDocument();
  return trigger;
}

describe("WorkspaceSwitcher", () => {
  it("renders the one membership a single-workspace account has", async () => {
    const user = userEvent.setup();
    renderSwitcher();

    await openMenu(user);

    const items = screen.getAllByRole("menuitemradio");
    expect(items).toHaveLength(1);
    // The name `/me` returned, not a string derived from the id. This assertion
    // is the whole difference between the switcher and the scaffold it replaced.
    expect(items[0]).toHaveAccessibleName(ACME.name);
    expect(items[0]).toBeChecked();
  });

  it("opens workspace creation and closes the menu", async () => {
    const onAdd = vi.fn();
    const user = userEvent.setup();
    renderSwitcher({ onAdd });

    await openMenu(user);
    await user.click(screen.getByRole("menuitem", { name: "Add workspace" }));

    expect(onAdd).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("reports the picked workspace id", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    renderSwitcher({ workspaces: [ACME, OTHER], onSelect });

    await openMenu(user);
    await user.click(screen.getByRole("menuitemradio", { name: OTHER.name }));

    expect(onSelect).toHaveBeenCalledWith(OTHER.id);
  });

  /**
   * The same choice made from the keyboard, which is not the same code path: a
   * pointer click on a Radix radio item and an `Enter` on the focused one go
   * through different handlers, and only one of them was ever exercised.
   */
  it("reports the picked workspace id when it is chosen from the keyboard", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    renderSwitcher({ workspaces: [ACME, OTHER], onSelect });

    screen.getByRole("button", { name: `Workspace: ${ACME.name}` }).focus();
    await user.keyboard("{Enter}");

    expect(await screen.findByRole("menu")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("menuitemradio", { name: ACME.name })).toHaveFocus(),
    );

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitemradio", { name: OTHER.name })).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledWith(OTHER.id);
  });

  it("ticks the current workspace and only that one", async () => {
    const user = userEvent.setup();
    renderSwitcher({ current: OTHER, workspaces: [ACME, OTHER] });

    await openMenu(user, `Workspace: ${OTHER.name}`);

    // `menuitemradio` and not `menuitem`, because exactly one workspace is
    // current at a time — which is what makes the tick meaningful rather than
    // decorative.
    expect(screen.getByRole("menuitemradio", { name: OTHER.name })).toBeChecked();
    expect(screen.getByRole("menuitemradio", { name: ACME.name })).not.toBeChecked();
  });

  /**
   * Every cold reload passes through this state: the shell paints before `/me`
   * answers, so the control has to name itself with nothing to name it after —
   * and must not appear a moment later and shove the rest of the top bar sideways.
   */
  it("falls back to a generic label when the workspace is unknown", () => {
    renderSwitcher({ current: null, workspaces: [] });

    expect(screen.getByRole("button", { name: "Workspace: Your workspace" })).toBeInTheDocument();
  });

  /**
   * The state on every cold reload, for as long as `/me` is in flight: the menu
   * is nothing but scaffold. Radix drops items carrying its `disabled` prop from
   * the roving-focus candidates, so a menu built only from those opens onto
   * nothing — arrow keys dead, typeahead dead. Driven from the keyboard, because
   * a pointer-opened menu focuses the surface rather than an item and would pass
   * either way.
   */
  it("is navigable from the keyboard when there are no workspaces", async () => {
    const user = userEvent.setup();
    renderSwitcher({ current: null, workspaces: [] });

    screen.getByRole("button", { name: "Workspace: Your workspace" }).focus();
    await user.keyboard("{Enter}");

    expect(await screen.findByRole("menu")).toBeInTheDocument();
    const empty = screen.getByRole("menuitem", { name: "No workspace to show" });
    await waitFor(() => expect(empty).toHaveFocus());
    expect(empty).toHaveAttribute("aria-disabled", "true");

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Add workspace" })).toHaveFocus();
  });

  /** Nothing to select, so a press must not read as one: the surface stays put. */
  it("does not close on a press of an inert item", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    renderSwitcher({ current: null, workspaces: [], onSelect });

    await openMenu(user, "Workspace: Your workspace");
    await user.click(screen.getByRole("menuitem", { name: "No workspace to show" }));

    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    renderSwitcher();

    const trigger = await openMenu(user);
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it.each(["dark", "light"] as const)(
    "has no axe violations while open in the %s theme",
    async (theme) => {
      const restore = withTheme(theme);
      const user = userEvent.setup();
      renderSwitcher();
      await openMenu(user);

      await expectNoAxeViolations(document.body, OVERLAY_AXE);
      restore();
    },
  );
});
