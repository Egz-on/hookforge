"use client";

import type { TimeBucket } from "@/lib/domain/time-buckets";
import { formatLatency } from "@/lib/utils/format";

import { TimeAxis, ValueAxis } from "./chart-axis";
import {
  bandPath,
  bucketMidMs,
  formatBucketWindow,
  latencyScale,
  plotArea,
  seriesPath,
  timeScale,
} from "./chart-scales";
import { ChartTooltip, useChartTooltip } from "./chart-tooltip";

/**
 * p50 as a line, p50–p95 as a shaded band. Accent-toned rather than
 * status-toned on purpose: latency is a *measurement*, not a verdict, and
 * painting it green or red would claim a judgement this sampled series has no
 * authority to make (the authoritative percentiles are the tiles above).
 *
 * Buckets whose percentiles are null are *gaps* in both the line and the band
 * (`defined()` in d3-shape): nobody measured anything there, and a line that
 * dived to zero would say somebody did. The dots exist for the degenerate case
 * a path cannot show — a single measured bucket between two gaps has no line
 * segment at all, but it still has a dot.
 */

const p50 = (bucket: TimeBucket) => bucket.p50LatencyMs;
const p95 = (bucket: TimeBucket) => bucket.p95LatencyMs;

export interface LatencyBandChartProps {
  buckets: readonly TimeBucket[];
  height?: number;
  ariaLabel: string;
}

export function LatencyBandChart({ buckets, height = 200, ariaLabel }: LatencyBandChartProps) {
  const plot = plotArea(height);
  const x = timeScale(buckets, plot.width);
  const y = latencyScale(buckets, plot.height);
  const { activeIndex, pointerProps } = useChartTooltip(buckets.length, plot);
  const active = activeIndex === null ? null : (buckets[activeIndex] ?? null);

  const band = bandPath(buckets, x, y, p50, p95);
  const median = seriesPath(buckets, x, y, p50);

  return (
    <div className="relative">
      <svg
        role="img"
        aria-label={ariaLabel}
        viewBox={`0 0 ${plot.viewWidth} ${plot.viewHeight}`}
        className="block w-full"
        {...pointerProps}
      >
        <ValueAxis scale={y} plot={plot} format={formatLatency} />
        <TimeAxis scale={x} plot={plot} />

        <g transform={`translate(${plot.left} ${plot.top})`}>
          {band ? (
            <path d={band} className="fill-[color-mix(in_srgb,var(--accent)_18%,transparent)]" />
          ) : null}
          {median ? (
            <path
              d={median}
              fill="none"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="stroke-accent-text"
            />
          ) : null}
          {buckets.map((bucket) =>
            bucket.p50LatencyMs === null ? null : (
              <circle
                key={bucket.startMs}
                cx={x(bucketMidMs(bucket))}
                cy={y(bucket.p50LatencyMs)}
                r={2}
                className="fill-accent-text"
              />
            ),
          )}
        </g>
      </svg>

      {active ? (
        <ChartTooltip
          x={plot.left + x(bucketMidMs(active))}
          plot={plot}
          label={formatBucketWindow(active)}
          rows={[
            {
              name: "p50",
              value: formatLatency(active.p50LatencyMs),
              swatchClassName: "bg-accent-text",
            },
            {
              name: "p95",
              value: formatLatency(active.p95LatencyMs),
              swatchClassName: "bg-[color-mix(in_srgb,var(--accent)_28%,transparent)]",
            },
          ]}
        />
      ) : null}
    </div>
  );
}
