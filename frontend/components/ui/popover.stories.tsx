import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Button } from "./button";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "./popover";

const meta = {
  title: "UI/Popover",
  component: Popover,
  parameters: { layout: "centered" },
  render: () => (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost">Filter deliveries</Button>
      </PopoverTrigger>
      <PopoverContent>
        <p className="font-display text-text text-[15px] font-semibold">Filter deliveries</p>
        <p className="mt-1.5">Narrow the stream to a single endpoint or delivery state.</p>
      </PopoverContent>
    </Popover>
  ),
} satisfies Meta<typeof Popover>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Anchored placements — Radix flips any of these away from a viewport edge. */
export const Placements: Story = {
  render: () => (
    <div className="flex flex-wrap gap-3">
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <Popover key={side}>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm">
              {side}
            </Button>
          </PopoverTrigger>
          <PopoverContent side={side} className="w-56">
            Opens on the {side} of its trigger.
          </PopoverContent>
        </Popover>
      ))}
    </div>
  ),
};

export const WithCloseAction: Story = {
  render: () => (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost">Rotate signing secret</Button>
      </PopoverTrigger>
      <PopoverContent>
        <p className="font-display text-text text-[15px] font-semibold">Rotate signing secret</p>
        <p className="mt-1.5">The previous secret keeps verifying for 24 hours.</p>
        <div className="mt-3.5 flex justify-end gap-2">
          <PopoverClose asChild>
            <Button variant="ghost" size="sm">
              Cancel
            </Button>
          </PopoverClose>
          <Button size="sm">Rotate</Button>
        </div>
      </PopoverContent>
    </Popover>
  ),
};
