import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";

import { NAV_ITEMS } from "./nav-items";
import { Sidebar, type SidebarProps } from "./sidebar";

const meta = {
  title: "Shell/Sidebar",
  component: Sidebar,
  parameters: { layout: "fullscreen" },
  args: {
    items: NAV_ITEMS,
    collapsed: false,
    onToggleCollapsed: () => {},
    currentPath: "/deliveries",
  },
  argTypes: {
    currentPath: { control: "text" },
  },
  // The nav fills whatever row the shell grid gives it, so a story needs a
  // height to stretch into or the collapse toggle sits under the last item.
  decorators: [
    (Story) => (
      <div className="flex h-[480px] items-stretch">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Sidebar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Expanded: Story = {};

export const Collapsed: Story = { args: { collapsed: true } };

/** A detail route keeps its section current — the highlight follows the URL down. */
export const OnADetailRoute: Story = {
  args: { currentPath: "/deliveries/dlv_9f2c41" },
};

/** No item matches, which is what the dashboard route looks like. */
export const NothingCurrent: Story = {
  args: { currentPath: "/dashboard" },
};

/**
 * `collapsed: false`, and still a rail: below `md` the width is the stylesheet's
 * decision, not the prop's. The story needs a real viewport rather than a narrow
 * decorator — a media query answers to the frame, not to the box the nav sits in.
 */
export const NarrowViewport: Story = {
  globals: { viewport: { value: "375-812" } },
};

export const Interactive: Story = {
  render: (args) => <CollapsibleSidebar {...args} />,
};

/** The `(app)` shell root owns and persists this state; the story fakes it locally. */
function CollapsibleSidebar(args: SidebarProps) {
  const [collapsed, setCollapsed] = useState(args.collapsed);

  return (
    <Sidebar {...args} collapsed={collapsed} onToggleCollapsed={() => setCollapsed((v) => !v)} />
  );
}
