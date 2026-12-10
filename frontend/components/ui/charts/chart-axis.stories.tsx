import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import type { TimeBucket } from "@/lib/domain/time-buckets";
import { formatCount, formatLatency } from "@/lib/utils/format";

import { TimeAxis, ValueAxis } from "./chart-axis";
import { countScale, latencyScale, plotArea, timeScale } from "./chart-scales";

/**
 * The axes on their own, drawn into an empty plot — the recessive ruler every
 * chart story lays its data over.
 */

const HOUR = 60 * 60_000;
const START = Date.UTC(2026, 6, 21, 0);

const BUCKETS: TimeBucket[] = Array.from({ length: 24 }, (_, index) => ({
  startMs: START + index * HOUR,
  endMs: START + (index + 1) * HOUR,
  success: 30,
  deadLetter: 2,
  total: 32,
  successRate: (30 / 32) * 100,
  p50LatencyMs: 140,
  p95LatencyMs: 900,
}));

const PLOT = plotArea(200);

const meta = {
  title: "UI/Charts/ChartAxis",
  parameters: { layout: "padded" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const CountAxis: Story = {
  render: () => (
    <svg viewBox={`0 0 ${PLOT.viewWidth} ${PLOT.viewHeight}`} className="block w-[640px]">
      <ValueAxis scale={countScale(BUCKETS, PLOT.height)} plot={PLOT} format={formatCount} />
      <TimeAxis scale={timeScale(BUCKETS, PLOT.width)} plot={PLOT} />
    </svg>
  ),
};

export const LatencyAxis: Story = {
  render: () => (
    <svg viewBox={`0 0 ${PLOT.viewWidth} ${PLOT.viewHeight}`} className="block w-[640px]">
      <ValueAxis scale={latencyScale(BUCKETS, PLOT.height)} plot={PLOT} format={formatLatency} />
      <TimeAxis scale={timeScale(BUCKETS, PLOT.width)} plot={PLOT} />
    </svg>
  ),
};
