import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { plotArea } from "./chart-scales";
import { ChartTooltip } from "./chart-tooltip";

/**
 * The surface alone, pinned at fixed anchors — in the app it only exists under
 * a pointer, which a static story cannot hold. The live behaviour is on the
 * three chart stories: hover any of them.
 */

const PLOT = plotArea(200);

const meta = {
  title: "UI/Charts/ChartTooltip",
  component: ChartTooltip,
  parameters: { layout: "padded" },
  args: {
    x: PLOT.viewWidth / 2,
    plot: PLOT,
    label: "Jul 21, 08:00–09:00",
    rows: [
      { name: "Delivered", value: "1,204", swatchClassName: "bg-success" },
      { name: "Dead-lettered", value: "3", swatchClassName: "bg-failed" },
    ],
  },
  render: (args) => (
    <div className="border-hairline relative h-40 w-[640px] rounded-xl border border-dashed">
      <ChartTooltip {...args} />
    </div>
  ),
} satisfies Meta<typeof ChartTooltip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** Anchored at the plot's far right: the clamp shifts it inward instead of clipping. */
export const ClampedAtTheEdge: Story = {
  args: { x: PLOT.viewWidth },
};
