import { cn } from "@/lib/utils/cn";

import { Skeleton } from "../skeleton";

/**
 * A chart before its buckets arrive. One block at the chart's own height plus
 * a short line where the legend will be, so the real content lands without the
 * page jumping — the whole reason a placeholder matches its layout.
 *
 * `aria-hidden` end to end, exactly as `skeleton.tsx` documents: the region
 * that owns the wait does the announcing, and this stands for content that has
 * nothing to say yet.
 */

export interface ChartSkeletonProps {
  /** Match the chart it stands in for; the default matches the charts' default. */
  height?: number;
  className?: string;
}

export function ChartSkeleton({ height = 200, className }: ChartSkeletonProps) {
  return (
    <span aria-hidden="true" className={cn("flex flex-col gap-3", className)}>
      <Skeleton className="w-40" />
      {/* The height is data (it mirrors a sibling chart's prop), so it travels
          as an inline style — a class cannot be built from a number at runtime. */}
      <span style={{ height }} className="block">
        <Skeleton variant="block" className="h-full rounded-[12px]" />
      </span>
    </span>
  );
}
