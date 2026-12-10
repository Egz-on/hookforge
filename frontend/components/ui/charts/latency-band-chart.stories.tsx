import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import type { TimeBucket } from "@/lib/domain/time-buckets";

import { ChartLegend } from "./chart-legend";
import { LatencyBandChart } from "./latency-band-chart";

const HOUR = 60 * 60_000;
const START = Date.UTC(2026, 6, 21, 0);

function bucket(index: number, p50: number | null, p95: number | null): TimeBucket {
  const measured = p50 !== null;
  return {
    startMs: START + index * HOUR,
    endMs: START + (index + 1) * HOUR,
    success: measured ? 20 : 0,
    deadLetter: 0,
    total: measured ? 20 : 0,
    successRate: measured ? 100 : null,
    p50LatencyMs: p50,
    p95LatencyMs: p95,
  };
}

/** A slow spike, a quiet gap, and an isolated measurement — the three hard cases. */
const DAY = Array.from({ length: 24 }, (_, index) => {
  if (index >= 8 && index <= 10) return bucket(index, null, null);
  if (index === 12) return bucket(index, 480, 2200);
  return bucket(index, 110 + ((index * 13) % 60), 380 + ((index * 31) % 240));
});

const meta = {
  title: "UI/Charts/LatencyBandChart",
  component: LatencyBandChart,
  parameters: { layout: "padded" },
  args: { buckets: DAY, ariaLabel: "Delivery latency percentiles" },
} satisfies Meta<typeof LatencyBandChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const WithLegend: Story = {
  render: (args) => (
    <div className="flex max-w-[760px] flex-col gap-3">
      <ChartLegend
        items={[
          { label: "p50", swatchClassName: "bg-accent-text" },
          {
            label: "p50–p95 band",
            swatchClassName: "bg-[color-mix(in_srgb,var(--accent)_28%,transparent)]",
          },
        ]}
      />
      <LatencyBandChart {...args} />
    </div>
  ),
};

/** A lone measured bucket has no line segment — the dot is what keeps it visible. */
export const IsolatedMeasurement: Story = {
  args: {
    buckets: [
      bucket(0, null, null),
      bucket(1, 240, 900),
      bucket(2, null, null),
      bucket(3, 130, 420),
      bucket(4, 150, 500),
    ],
  },
};
