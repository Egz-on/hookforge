import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import type { DeliveryState } from "@/lib/domain/types";

import { StatusPill, type StatusPillSize } from "./status-pill";

const STATES: DeliveryState[] = ["pending", "retrying", "success", "failed", "dead_letter"];
const SIZES: StatusPillSize[] = ["sm", "md"];

const meta = {
  title: "UI/StatusPill",
  component: StatusPill,
  args: { state: "retrying" },
  argTypes: {
    state: { control: "select", options: STATES },
    size: { control: "select", options: SIZES },
  },
} satisfies Meta<typeof StatusPill>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const States: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      {STATES.map((state) => (
        <StatusPill key={state} {...args} state={state} />
      ))}
    </div>
  ),
};

export const Sizes: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      {SIZES.map((size) => (
        <StatusPill key={size} {...args} size={size} />
      ))}
    </div>
  ),
};

/** The landing page renames the states to protocol words; the pill still reads as a pill. */
export const CustomLabels: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      <StatusPill {...args} state="pending">
        HMAC
      </StatusPill>
      <StatusPill {...args} state="retrying">
        BACKOFF
      </StatusPill>
      <StatusPill {...args} state="success">
        LOGGED
      </StatusPill>
    </div>
  ),
};
