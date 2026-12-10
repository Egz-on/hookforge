"use client";

import type { TimeBucket } from "@/lib/domain/time-buckets";
import { formatCount } from "@/lib/utils/format";

import { TimeAxis, ValueAxis } from "./chart-axis";
import {
  bucketMidMs,
  formatBucketWindow,
  plotArea,
  rateScale,
  seriesPath,
  timeScale,
} from "./chart-scales";
import { ChartTooltip, useChartTooltip } from "./chart-tooltip";

/**
 * Success rate per bucket on a **fixed** 0–100 axis: a scale that zoomed into
 * 97–100 would turn a healthy jitter into a cliff. Empty buckets are gaps, not
 * zeros — `successRate` is null where nothing completed, because 0% would mean
 * "everything failed" about an hour in which nothing happened.
 *
 * The success token is doing status work here, not decoration: the line *is*
 * the share of the success outcome, the same meaning the pills and tiles spend
 * that colour on. The legend and the table fallback carry the words.
 */

const rate = (bucket: TimeBucket) => bucket.successRate;

export interface SuccessRateChartProps {
  buckets: readonly TimeBucket[];
  height?: number;
  ariaLabel: string;
}

export function SuccessRateChart({ buckets, height = 200, ariaLabel }: SuccessRateChartProps) {
  const plot = plotArea(height);
  const x = timeScale(buckets, plot.width);
  const y = rateScale(plot.height);
  const { activeIndex, pointerProps } = useChartTooltip(buckets.length, plot);
  const active = activeIndex === null ? null : (buckets[activeIndex] ?? null);

  const series = seriesPath(buckets, x, y, rate);

  return (
    <div className="relative">
      <svg
        role="img"
        aria-label={ariaLabel}
        viewBox={`0 0 ${plot.viewWidth} ${plot.viewHeight}`}
        className="block w-full"
        {...pointerProps}
      >
        <ValueAxis scale={y} plot={plot} format={(value) => `${value}%`} />
        <TimeAxis scale={x} plot={plot} />

        <g transform={`translate(${plot.left} ${plot.top})`}>
          {series ? (
            <path
              d={series}
              fill="none"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="stroke-success"
            />
          ) : null}
          {/* Dots for the case a path cannot draw: one measured bucket between
              gaps has no segment, but it still happened. */}
          {buckets.map((bucket) =>
            bucket.successRate === null ? null : (
              <circle
                key={bucket.startMs}
                cx={x(bucketMidMs(bucket))}
                cy={y(bucket.successRate)}
                r={2}
                className="fill-success"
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
              name: "Success rate",
              value: active.successRate === null ? "—" : `${active.successRate.toFixed(1)}%`,
              swatchClassName: "bg-success",
            },
            { name: "Outcomes", value: formatCount(active.total) },
          ]}
        />
      ) : null}
    </div>
  );
}
