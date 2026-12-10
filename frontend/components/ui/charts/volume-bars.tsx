"use client";

import type { TimeBucket } from "@/lib/domain/time-buckets";
import { formatCount } from "@/lib/utils/format";

import { TimeAxis, ValueAxis } from "./chart-axis";
import { bucketMidMs, countScale, formatBucketWindow, plotArea, timeScale } from "./chart-scales";
import { ChartTooltip, useChartTooltip } from "./chart-tooltip";

/**
 * Outcomes per bucket, stacked: delivered under dead-lettered, on the status
 * tokens the rest of the console already means by those colours. The colour is
 * never alone — the legend and the table fallback beside this carry the words,
 * and the tooltip repeats them per bucket.
 *
 * An empty bucket draws no bar at all, and that is a reading: the lattice from
 * `bucketize` is always complete, so a gap in the bars *is* "nothing completed
 * here", with the axis still ticking through it.
 */

/** Breathing room between stacked segments and between neighbouring bars. */
const SEGMENT_GAP = 2;

export interface VolumeBarsProps {
  buckets: readonly TimeBucket[];
  height?: number;
  /** Names the drawing for AT ("Delivery volume over the last 24 hours"). */
  ariaLabel: string;
}

export function VolumeBars({ buckets, height = 200, ariaLabel }: VolumeBarsProps) {
  const plot = plotArea(height);
  const x = timeScale(buckets, plot.width);
  const y = countScale(buckets, plot.height);
  const { activeIndex, pointerProps } = useChartTooltip(buckets.length, plot);
  const active = activeIndex === null ? null : (buckets[activeIndex] ?? null);

  const step = plot.width / Math.max(1, buckets.length);
  const barWidth = Math.max(2, step - Math.max(SEGMENT_GAP, step * 0.2));
  const baseline = plot.top + plot.height;

  return (
    <div className="relative">
      <svg
        role="img"
        aria-label={ariaLabel}
        viewBox={`0 0 ${plot.viewWidth} ${plot.viewHeight}`}
        className="block w-full"
        {...pointerProps}
      >
        <ValueAxis scale={y} plot={plot} format={formatCount} />
        <TimeAxis scale={x} plot={plot} />

        {buckets.map((bucket) => {
          if (bucket.total === 0) return null;

          const left = plot.left + x(bucketMidMs(bucket)) - barWidth / 2;
          const successTop = plot.top + y(bucket.success);
          const successHeight = baseline - successTop;
          // The spacer is carved out of the upper segment rather than added
          // between them, so the column's total height still reads as `total`.
          const gap = bucket.success > 0 && bucket.deadLetter > 0 ? SEGMENT_GAP : 0;
          const deadTop = plot.top + y(bucket.total);
          const deadHeight = Math.max(0, successTop - deadTop - gap);

          return (
            <g key={bucket.startMs}>
              {bucket.success > 0 ? (
                <rect
                  x={left}
                  y={successTop}
                  width={barWidth}
                  height={successHeight}
                  rx={1.5}
                  className="fill-success"
                />
              ) : null}
              {bucket.deadLetter > 0 && deadHeight > 0 ? (
                <rect
                  x={left}
                  y={deadTop}
                  width={barWidth}
                  height={deadHeight}
                  rx={1.5}
                  className="fill-failed"
                />
              ) : null}
            </g>
          );
        })}
      </svg>

      {active ? (
        <ChartTooltip
          x={plot.left + x(bucketMidMs(active))}
          plot={plot}
          label={formatBucketWindow(active)}
          rows={[
            {
              name: "Delivered",
              value: formatCount(active.success),
              swatchClassName: "bg-success",
            },
            {
              name: "Dead-lettered",
              value: formatCount(active.deadLetter),
              swatchClassName: "bg-failed",
            },
          ]}
        />
      ) : null}
    </div>
  );
}
