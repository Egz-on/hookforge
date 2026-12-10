import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { Command } from "@/lib/domain/command";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";

import { CommandPalette } from "./command-palette";

const COMMANDS: Command[] = [
  { id: "nav.endpoints", label: "Go to Endpoints", group: "Navigate", hint: "g e" },
  { id: "nav.deliveries", label: "Go to Deliveries", group: "Navigate", hint: "g d" },
  { id: "theme.toggle", label: "Toggle theme", group: "Workspace", keywords: ["dark", "light"] },
  { id: "session.logout", label: "Log out", group: "Workspace" },
  // No group: it must still render, and it must not invent a heading.
  { id: "endpoint.create", label: "New endpoint", hint: "c" },
  { id: "delivery.replay", label: "Replay delivery", group: "Workspace", disabled: true },
];

/**
 * The palette is controlled, so the test has to own `open` — and the trigger is
 * real rather than an `open` prop set to `true`, because half of what is being
 * asserted here (the focus trap, the focus restore) only means anything relative
 * to the element focus came from.
 */
function Harness({
  commands = COMMANDS,
  onRun = () => {},
}: {
  commands?: readonly Command[];
  onRun?: (command: Command) => void;
} = {}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Search
      </button>
      <CommandPalette commands={commands} open={open} onOpenChange={setOpen} onRun={onRun} />
    </>
  );
}

async function openPalette() {
  await userEvent.click(screen.getByRole("button", { name: "Search" }));
  return screen.getByRole("dialog");
}

describe("CommandPalette", () => {
  it("opens with the caret in the search field rather than on the close button", async () => {
    render(<Harness />);
    await openPalette();

    expect(screen.getByRole("combobox")).toHaveFocus();
  });

  it("names the dialog and its search field without printing a heading", async () => {
    render(<Harness />);
    const dialog = await openPalette();

    expect(dialog).toHaveAccessibleName("Command palette");
    expect(screen.getByRole("combobox")).toHaveAccessibleName("Commands");
    // The title exists for assistive technology only — nothing renders above the
    // search field — so it is a heading whose whole content is visually hidden.
    expect(screen.getByRole("heading", { hidden: true }).firstElementChild).toHaveClass("sr-only");
  });

  it("files commands under their group and leaves an ungrouped one loose", async () => {
    render(<Harness />);
    await openPalette();

    expect(screen.getByText("Navigate")).toBeInTheDocument();
    expect(screen.getByText("Workspace")).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(COMMANDS.length);
    expect(screen.getByRole("option", { name: /New endpoint/ })).toBeInTheDocument();
  });

  it("prints the hint in a mono, tabular figure so shortcuts line up down the column", async () => {
    render(<Harness />);
    await openPalette();

    const hint = screen.getByText("g d");
    expect(hint.tagName).toBe("KBD");
    expect(hint).toHaveClass("font-mono", "tabular-nums");
  });

  it("filters as the user types", async () => {
    render(<Harness />);
    await openPalette();

    await userEvent.keyboard("deliveries");

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("Go to Deliveries");
  });

  it("matches on keywords the label never says", async () => {
    render(<Harness />);
    await openPalette();

    await userEvent.keyboard("dark");

    expect(screen.getByRole("option", { name: /Toggle theme/ })).toBeInTheDocument();
  });

  it("shows the empty state instead of an empty box", async () => {
    render(<Harness />);
    await openPalette();

    await userEvent.keyboard("zzzz");

    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText("No matching commands")).toBeInTheDocument();
  });

  it("hands the picked command back and dismisses itself", async () => {
    const onRun = vi.fn();
    render(<Harness onRun={onRun} />);
    await openPalette();

    await userEvent.click(screen.getByRole("option", { name: /Log out/ }));

    expect(onRun).toHaveBeenCalledTimes(1);
    expect(onRun.mock.calls[0]?.[0]).toMatchObject({ id: "session.logout" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("will not run a disabled command, by pointer or by keyboard", async () => {
    const onRun = vi.fn();
    render(<Harness onRun={onRun} />);
    await openPalette();

    // Filtered down to the disabled row alone: the arrow keys skip it, so there
    // is nothing selected for Enter to run.
    await userEvent.keyboard("replay");
    const disabled = screen.getByRole("option", { name: /Replay delivery/ });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(disabled).toHaveAttribute("aria-disabled", "true");

    await userEvent.keyboard("{Enter}");
    expect(onRun).not.toHaveBeenCalled();

    await userEvent.click(disabled);
    expect(onRun).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("traps focus while open and returns it to the trigger on close", async () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Search" });
    const dialog = await openPalette();

    // Two tabbables inside — the search field and the close button — so a third
    // Tab proves the scope wrapped rather than escaping to the trigger behind it.
    await userEvent.tab();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await userEvent.tab();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await userEvent.tab();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it.each(["dark", "light"] as const)(
    "has no axe violations open in the %s theme",
    async (theme) => {
      const restore = withTheme(theme);
      const { baseElement } = render(<Harness />);
      await openPalette();

      // Portalled out of the render container, so the whole document is the
      // fragment under test.
      await expectNoAxeViolations(baseElement);
      restore();
    },
  );
});
