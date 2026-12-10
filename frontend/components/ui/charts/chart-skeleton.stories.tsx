import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Panel } from "@/components/ui/panel";

import { ChartSkeleton } from "./chart-skeleton";

const meta = {
  title: "UI/Charts/ChartSkeleton",
  component: ChartSkeleton,
  parameters: { layout: "padded" },
} satisfies Meta<typeof ChartSkeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** In situ: what an analytics panel shows while its buckets are in flight. */
export const InAPanel: Story = {
  render: () => (
    <Panel header="Volume by outcome" className="max-w-[720px]">
      <ChartSkeleton />
    </Panel>
  ),
};
