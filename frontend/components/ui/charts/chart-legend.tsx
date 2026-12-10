import { cn } from "@/lib/utils/cn";

/**
 * The words beside the colours. Every series is named in text here (and again
 * in the table fallback), so colour is never the only carrier of identity —
 * the non-colour redundancy rule the charts are built around.
 *
 * A real focusable `<ul>` rather than a decorative row: a keyboard user
 * scanning a chart page can land on the legend and have the series read out,
 * instead of tabbing straight past the one element that explains the picture.
 */

export interface ChartLegendItem {
  label: string;
  /** Token utility for the swatch — `bg-success`, `bg-failed`, an arbitrary `bg-[…var(--accent)…]`. */
  swatchClassName: string;
}

export interface ChartLegendProps {
  items: readonly ChartLegendItem[];
  className?: string;
}

export function ChartLegend({ items, className }: ChartLegendProps) {
  return (
    <ul
      tabIndex={0}
      aria-label="Chart legend"
      className={cn(
        "text-muted flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]",
        className,
      )}
    >
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn("inline-block h-2.5 w-2.5 rounded-[3px]", item.swatchClassName)}
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}
