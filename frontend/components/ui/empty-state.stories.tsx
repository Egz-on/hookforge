import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Button } from "./button";
import { EmptyState } from "./empty-state";

/** Stand-in for the icon set; the real console passes its own SVG. */
const Icon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="size-5">
    <path d="M4 7h16M4 12h16M4 17h9" strokeLinecap="round" />
  </svg>
);

const meta = {
  title: "UI/EmptyState",
  component: EmptyState,
  args: {
    icon: <Icon />,
    title: "No deliveries yet",
    description: "Send a test event to your endpoint and the first attempt will appear here.",
  },
  decorators: [
    (Story) => (
      <div className="border-hairline bg-panel w-full max-w-[520px] rounded-[14px] border">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof EmptyState>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const WithAction: Story = {
  args: { action: <Button>Send test event</Button> },
};

export const TitleOnly: Story = {
  args: { icon: undefined, description: undefined, title: "Nothing matched that filter" },
};

export const WithoutIcon: Story = {
  args: { icon: undefined, action: <Button variant="ghost">Clear filters</Button> },
};
