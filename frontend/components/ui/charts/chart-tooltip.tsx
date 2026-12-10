"use client";

import { useCallback, useState, type PointerEvent } from "react";

import { cn } from "@/lib/utils/cn";

import { nearestBucketIndex, type PlotArea } from "./chart-scales";

/**
 * The pointer-tracked readout, split into a hook (which bucket is under the
 * pointer) and a surface (what it says). The split is why the three charts can
 * stay small: each one owns its rows, none of them owns pointer maths.
 *
 * The whole layer is `aria-hidden` and pointer-only by design. A hover readout
 * is unreachable, unpageable content for assistive tech, so the accessible
 * reading of every chart is the `DataTableFallback` beside it — this is the
 * sighted shortcut, not the record.
 *
 * Making the charts client components is the accepted cost of this file: the
 * tooltip needs state and the SVG needs pointer handlers, and a server-safe
 * chart wrapped in a client interaction shell would split one drawing across
 * two files to save a bundle entry the page (already a client screen) pays for
 * anyway. Documented here because the alternative was considered.
 */

export interface ChartPointerProps {
  onPointerMove(event: PointerEvent<SVGSVGElement>): void;
  onPointerLeave(): void;
}

export interface UseChartTooltipResult {
  /** Index of the bucket under the pointer, or null when it is elsewhere. */
  activeIndex: number | null;
  /** Spread onto the `<svg>`; the SVG is the hit area, not the individual marks. */
  pointerProps: ChartPointerProps;
}

export function useChartTooltip(bucketCount: number, plot: PlotArea): UseChartTooltipResult {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const onPointerMove = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      // jsdom (and a display:none chart) reports a zero-size box; a divide by
      // zero here would make every subsequent fraction NaN and pin the tooltip.
      if (rect.width === 0) return;

      // Client pixels → viewBox units → fraction across the plot. One ratio,
      // because every chart shares `VIEW_WIDTH` as its drawing resolution.
      const viewX = ((event.clientX - rect.left) / rect.width) * plot.viewWidth;
      const fraction = (viewX - plot.left) / plot.width;
      setActiveIndex(nearestBucketIndex(fraction, bucketCount));
    },
    [bucketCount, plot.left, plot.width, plot.viewWidth],
  );

  const onPointerLeave = useCallback(() => setActiveIndex(null), []);

  return { activeIndex, pointerProps: { onPointerMove, onPointerLeave } };
}

export interface ChartTooltipRow {
  name: string;
  value: string;
  /** Same token utility as the matching legend swatch, so the pairing is visual too. */
  swatchClassName?: string;
}

export interface ChartTooltipProps {
  /** Horizontal anchor in viewBox units — the active bucket's midpoint. */
  x: number;
  plot: PlotArea;
  /** The bucket's window, already formatted. */
  label: string;
  rows: readonly ChartTooltipRow[];
  className?: string;
}

export function ChartTooltip({ x, plot, label, rows, className }: ChartTooltipProps) {
  // Positioned as a *percentage* of the wrapper, because the SVG scales with
  // its container and viewBox units are not CSS pixels. Clamped so the readout
  // near either edge shifts inward instead of clipping.
  const left = Math.min(88, Math.max(12, (x / plot.viewWidth) * 100));

  return (
    <div
      aria-hidden="true"
      style={{ left: `${left}%` }}
      className={cn(
        "border-hairline bg-raised shadow-panel pointer-events-none absolute top-2 z-10",
        "-translate-x-1/2 rounded-lg border px-3 py-2",
        className,
      )}
    >
      <p className="text-faint font-mono text-[11px] whitespace-nowrap tabular-nums">{label}</p>
      <dl className="mt-1 flex flex-col gap-0.5">
        {rows.map((row) => (
          <div key={row.name} className="flex items-baseline justify-between gap-4">
            <dt className="text-muted flex items-center gap-1.5 text-[12px] whitespace-nowrap">
              {row.swatchClassName ? (
                <span
                  aria-hidden="true"
                  className={cn("inline-block h-2 w-2 rounded-[2px]", row.swatchClassName)}
                />
              ) : null}
              {row.name}
            </dt>
            <dd className="text-text font-mono text-[12px] whitespace-nowrap tabular-nums">
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
