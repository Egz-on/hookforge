import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { ChartLegend } from "./chart-legend";

const meta = {
  title: "UI/Charts/ChartLegend",
  component: ChartLegend,
  parameters: { layout: "centered" },
  args: {
    items: [
      { label: "Delivered", swatchClassName: "bg-success" },
      { label: "Dead-lettered", swatchClassName: "bg-failed" },
    ],
  },
} satisfies Meta<typeof ChartLegend>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** The latency pairing: a solid line swatch and its translucent band. */
export const LatencySeries: Story = {
  args: {
    items: [
      { label: "p50", swatchClassName: "bg-accent-text" },
      {
        label: "p50–p95 band",
        swatchClassName: "bg-[color-mix(in_srgb,var(--accent)_28%,transparent)]",
      },
    ],
  },
};
