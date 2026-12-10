import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Button } from "./button";
import { Spinner } from "./spinner";

const meta = {
  title: "UI/Spinner",
  component: Spinner,
} satisfies Meta<typeof Spinner>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const Sizes: Story = {
  render: () => (
    <div className="flex items-center gap-5">
      <Spinner size="sm" />
      <Spinner size="md" />
      <Spinner size="lg" />
    </div>
  ),
};

/** The point of `currentColor`: one spinner, every surface it lands on. */
export const InheritsItsSurface: Story = {
  render: () => (
    <div className="flex items-center gap-3">
      <Button loading>Dispatching</Button>
      <Button variant="ghost" loading>
        Dispatching
      </Button>
      <span className="text-retrying inline-flex items-center gap-2 text-sm">
        <Spinner size="sm" label={null} />
        Retrying in 4s
      </span>
    </div>
  ),
};
