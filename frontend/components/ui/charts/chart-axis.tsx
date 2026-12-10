import type { ScaleLinear, ScaleTime } from "d3-scale";

import { formatTimeTick, type PlotArea } from "./chart-scales";

/**
 * The axes, shared by all three charts so a tick can only be styled once.
 *
 * Deliberately recessive: hairline gridlines, faint 10px labels, no axis
 * spine. The data is the chart; the axes are the ruler you glance at. Both
 * groups are `aria-hidden` — the SVG they sit in is a single labelled image,
 * and its accessible reading is the `DataTableFallback` beside it, so exposing
 * forty tick texts to a screen reader would be noise pretending to be access.
 */

/** One knob for every tick label, so the three charts cannot drift apart. */
const TICK_TEXT = "fill-faint font-mono text-[10px] tabular-nums";

export interface TimeAxisProps {
  scale: ScaleTime<number, number>;
  plot: PlotArea;
}

export function TimeAxis({ scale, plot }: TimeAxisProps) {
  const [start, end] = scale.domain();
  const spanMs = (end?.getTime() ?? 0) - (start?.getTime() ?? 0);

  return (
    <g aria-hidden="true">
      {scale.ticks(5).map((tick) => (
        <text
          key={tick.getTime()}
          x={plot.left + scale(tick)}
          y={plot.top + plot.height + 16}
          textAnchor="middle"
          className={TICK_TEXT}
        >
          {formatTimeTick(tick.getTime(), spanMs)}
        </text>
      ))}
    </g>
  );
}

export interface ValueAxisProps {
  scale: ScaleLinear<number, number>;
  plot: PlotArea;
  format(value: number): string;
}

export function ValueAxis({ scale, plot, format }: ValueAxisProps) {
  return (
    <g aria-hidden="true">
      {scale.ticks(4).map((tick) => (
        <g key={tick}>
          {/* The gridline doubles as the axis: a separate spine would be one
              more stroke saying nothing the baseline gridline does not. */}
          <line
            x1={plot.left}
            x2={plot.left + plot.width}
            y1={plot.top + scale(tick)}
            y2={plot.top + scale(tick)}
            className="stroke-hairline"
            strokeWidth={1}
          />
          <text
            x={plot.left - 8}
            y={plot.top + scale(tick) + 3}
            textAnchor="end"
            className={TICK_TEXT}
          >
            {format(tick)}
          </text>
        </g>
      ))}
    </g>
  );
}
