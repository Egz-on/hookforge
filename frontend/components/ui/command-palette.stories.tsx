import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";

import type { Command } from "@/lib/domain/command";

import { Button } from "./button";
import { CommandPalette } from "./command-palette";

/**
 * The registry the `(app)` shell root actually builds, minus the closures: the
 * four nav destinations, the theme toggle and the sign-out. Enough rows for the
 * grouping, the ungrouped bucket and the disabled state to be visible at once.
 */
const COMMANDS: Command[] = [
  { id: "nav:/endpoints", label: "Go to Endpoints", group: "Go to", keywords: ["hooks", "urls"] },
  { id: "nav:/deliveries", label: "Go to Deliveries", group: "Go to", keywords: ["attempts"] },
  { id: "nav:/analytics", label: "Go to Analytics", group: "Go to" },
  { id: "nav:/settings", label: "Go to Settings", group: "Go to" },
  { id: "theme:toggle", label: "Switch to light theme", group: "Preferences", hint: "⇧⌘L" },
  { id: "session:logout", label: "Log out", group: "Account", keywords: ["sign out"] },
  // Ungrouped, and last: the palette keeps first-appearance order rather than
  // hoisting the headingless bucket to the top.
  { id: "endpoint:new", label: "New endpoint" },
  // Phase 3 registers this for real; here it stands in for a command that is
  // momentarily impossible and says so instead of disappearing.
  { id: "delivery:replay", label: "Replay delivery", group: "Account", disabled: true },
];

const meta = {
  title: "UI/CommandPalette",
  component: CommandPalette,
  parameters: { layout: "centered" },
  args: { commands: COMMANDS, open: true, onOpenChange: () => {}, onRun: () => {} },
} satisfies Meta<typeof CommandPalette>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * `open` is a control, so the docs page mounts the palette without the keystroke
 * — the global ⌘K listener is `features/command`'s, not this component's.
 */
export const Open: Story = {};

/** What a registry with nothing in it looks like: cmdk's empty branch, not a blank sheet. */
export const Empty: Story = { args: { commands: [] } };

/**
 * The real interaction, because focus is the half of this component a static
 * story cannot show: opening moves the caret into the search field, and Escape
 * puts it back on the button that opened it.
 */
export const FromATrigger: Story = {
  render: (args) => {
    const [open, setOpen] = useState(false);

    return (
      <>
        <Button onClick={() => setOpen(true)}>Open palette</Button>
        <CommandPalette {...args} open={open} onOpenChange={setOpen} />
      </>
    );
  },
};
