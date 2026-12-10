import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { SELF_HOST_RECIPE } from "@/lib/marketing/install-commands";

import { CommandStrip } from "./command-strip";

const meta = {
  title: "UI/CommandStrip",
  component: CommandStrip,
} satisfies Meta<typeof CommandStrip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/**
 * The window title is chrome and hides below `sm` — the first thing to go before
 * the title bar wraps. This is the layout a phone actually gets.
 */
export const Narrow: Story = {
  render: () => (
    <div className="w-[360px]">
      <CommandStrip />
    </div>
  ),
};

/**
 * The fixed-recipe variant (Phase 5): one command, no tablist, no persistence —
 * the self-host strip and the SDK pages' install line.
 */
export const FixedRecipe: Story = {
  args: {
    recipe: SELF_HOST_RECIPE,
    title: "hookforge — self-host",
  },
};
