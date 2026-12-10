import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import type { TimeBucket } from "@/lib/domain/time-buckets";

import { ChartLegend } from "./chart-legend";
import { DataTableFallback } from "./data-table-fallback";
import { VolumeBars } from "./volume-bars";

const HOUR = 60 * 60_000;
const START = Date.UTC(2026, 6, 21, 0);

function bucket(index: number, success: number, deadLetter: number): TimeBucket {
  const total = success + deadLetter;
  return {
    startMs: START + index * HOUR,
    endMs: START + (index + 1) * HOUR,
    success,
    deadLetter,
    total,
    successRate: total === 0 ? null : (success / total) * 100,
    p50LatencyMs: total === 0 ? null : 120 + index * 7,
    p95LatencyMs: total === 0 ? null : 400 + index * 20,
  };
}

/** A day of traffic with a quiet spell and one bad hour, so every case renders. */
const DAY = Array.from({ length: 24 }, (_, index) => {
  if (index >= 3 && index <= 5) return bucket(index, 0, 0);
  if (index === 14) return bucket(index, 9, 21);
  return bucket(index, 20 + ((index * 7) % 30), index % 4 === 0 ? 2 : 0);
});

const meta = {
  title: "UI/Charts/VolumeBars",
  component: VolumeBars,
  parameters: { layout: "padded" },
  args: { buckets: DAY, ariaLabel: "Delivery volume by outcome" },
} satisfies Meta<typeof VolumeBars>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** The composition every analytics panel ships: words first, picture, then the record. */
export const WithLegendAndFallback: Story = {
  render: (args) => (
    <div className="flex max-w-[760px] flex-col gap-3">
      <ChartLegend
        items={[
          { label: "Delivered", swatchClassName: "bg-success" },
          { label: "Dead-lettered", swatchClassName: "bg-failed" },
        ]}
      />
      <VolumeBars {...args} />
      <DataTableFallback buckets={args.buckets} caption="Delivery volume by outcome, per hour" />
    </div>
  ),
};

/** Quiet hours draw nothing at all — a gap is a reading, not a rendering bug. */
export const SparseWindow: Story = {
  args: { buckets: [bucket(0, 3, 1), bucket(1, 0, 0), bucket(2, 0, 0), bucket(3, 0, 2)] },
};
