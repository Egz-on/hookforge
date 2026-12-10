import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Skeleton, type SkeletonVariant } from "./skeleton";

const VARIANTS: SkeletonVariant[] = ["line", "block", "circle"];

const meta = {
  title: "UI/Skeleton",
  component: Skeleton,
  argTypes: {
    variant: { control: "select", options: VARIANTS },
    lines: { control: { type: "number", min: 1, max: 8 } },
  },
  decorators: [
    (Story) => (
      <div className="w-full max-w-[420px]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Skeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const Variants: Story = {
  render: (args) => (
    <div className="flex flex-col gap-5">
      {VARIANTS.map((variant) => (
        <Skeleton key={variant} {...args} variant={variant} />
      ))}
    </div>
  ),
};

export const Paragraph: Story = {
  args: { variant: "line", lines: 4 },
};

/** How a loading row actually looks: avatar, then two lines of metadata. */
export const DeliveryRow: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      <Skeleton variant="circle" />
      <Skeleton variant="line" lines={2} className="flex-1" />
    </div>
  ),
};
