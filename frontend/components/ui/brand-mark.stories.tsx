import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { BrandMark } from "./brand-mark";

const meta = {
  title: "UI/BrandMark",
  component: BrandMark,
  args: { className: "size-24" },
} satisfies Meta<typeof BrandMark>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** It has to survive favicon size: the eye, bowl and dot still read at 16px. */
export const Sizes: Story = {
  render: () => (
    <div className="text-text flex items-end gap-5">
      {["size-24", "size-12", "size-8", "size-4"].map((size) => (
        <BrandMark key={size} className={size} />
      ))}
    </div>
  ),
};

/** The dot follows `currentColor`, so it inherits whatever surface it lands on. */
export const InheritsItsSurface: Story = {
  render: () => (
    <div className="flex items-center gap-5">
      <BrandMark className="text-text size-12" />
      <BrandMark className="text-muted size-12" />
      <BrandMark className="text-accent size-12" />
    </div>
  ),
};
