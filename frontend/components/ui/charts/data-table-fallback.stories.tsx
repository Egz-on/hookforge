import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import type { TimeBucket } from "@/lib/domain/time-buckets";

import { DataTableFallback } from "./data-table-fallback";

const HOUR = 60 * 60_000;
const START = Date.UTC(2026, 6, 21, 8);

function bucket(index: number, success: number, deadLetter: number): TimeBucket {
  const total = success + deadLetter;
  return {
    startMs: START + index * HOUR,
    endMs: START + (index + 1) * HOUR,
    success,
    deadLetter,
    total,
    successRate: total === 0 ? null : (success / total) * 100,
    p50LatencyMs: total === 0 ? null : 120 + index * 10,
    p95LatencyMs: total === 0 ? null : 450 + index * 40,
  };
}

const meta = {
  title: "UI/Charts/DataTableFallback",
  component: DataTableFallback,
  parameters: { layout: "padded" },
  args: {
    buckets: [bucket(0, 1200, 3), bucket(1, 0, 0), bucket(2, 640, 12), bucket(3, 18, 18)],
    caption: "Delivery volume by outcome, per hour",
  },
} satisfies Meta<typeof DataTableFallback>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

/** An empty window still discloses honestly: one row of copy, no fake zeros. */
export const EmptyWindow: Story = {
  args: { buckets: [] },
};
