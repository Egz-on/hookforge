import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import type { TimeBucket } from "@/lib/domain/time-buckets";

import { ChartLegend } from "./chart-legend";
import { SuccessRateChart } from "./success-rate-chart";

const HOUR = 60 * 60_000;
const START = Date.UTC(2026, 6, 21, 0);

function bucket(index: number, rate: number | null): TimeBucket {
  const total = rate === null ? 0 : 40;
  const success = rate === null ? 0 : Math.round((rate / 100) * total);
  return {
    startMs: START + index * HOUR,
    endMs: START + (index + 1) * HOUR,
    success,
    deadLetter: total - success,
    total,
    successRate: rate,
    p50LatencyMs: null,
    p95LatencyMs: null,
  };
}

/** A healthy day with one incident dip and a quiet gap — on the pinned 0–100 axis. */
const DAY = Array.from({ length: 24 }, (_, index) => {
  if (index >= 4 && index <= 5) return bucket(index, null);
  if (index === 14) return bucket(index, 35);
  return bucket(index, 96 + ((index * 3) % 5));
});

const meta = {
  title: "UI/Charts/SuccessRateChart",
  component: SuccessRateChart,
  parameters: { layout: "padded" },
  args: { buckets: DAY, ariaLabel: "Delivery success rate" },
} satisfies Meta<typeof SuccessRateChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const WithLegend: Story = {
  render: (args) => (
    <div className="flex max-w-[760px] flex-col gap-3">
      <ChartLegend items={[{ label: "Success rate", swatchClassName: "bg-success" }]} />
      <SuccessRateChart {...args} />
    </div>
  ),
};

/** All-healthy traffic hugs the top of the axis instead of zooming into it. */
export const SteadyHundred: Story = {
  args: { buckets: Array.from({ length: 12 }, (_, index) => bucket(index, 100)) },
};
