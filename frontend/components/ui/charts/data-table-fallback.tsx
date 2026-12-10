import type { TimeBucket } from "@/lib/domain/time-buckets";
import { cn } from "@/lib/utils/cn";
import { formatCount, formatLatency } from "@/lib/utils/format";

import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from "../table";
import { formatBucketWindow } from "./chart-scales";

/**
 * The chart's accessible reading: the same buckets, as a real table.
 *
 * The SVG beside this is one labelled image, and its tooltip is pointer-only —
 * so for a screen reader, a keyboard, or anyone who wants the numbers rather
 * than the shape, this is the record. A native `<details>` rather than a
 * toggle button because disclosure is exactly what the element does: focusable
 * summary, keyboard toggling, and open-state semantics with zero script.
 */

const COLUMNS = 6;

export interface DataTableFallbackProps {
  buckets: readonly TimeBucket[];
  /** The table's `<caption>`; name the chart it stands in for. */
  caption: string;
  className?: string;
}

export function DataTableFallback({ buckets, caption, className }: DataTableFallbackProps) {
  return (
    <details className={className}>
      {/* `min-h-11` on the summary itself: the disclosure triangle is the whole
          affordance, and a 20px text line is not a target anyone can hit. */}
      <summary className="text-muted hover:text-text flex min-h-11 w-fit cursor-pointer items-center text-[13px] font-medium transition-colors duration-100">
        View as table
      </summary>

      <Table caption={caption} density="dense" className={cn("mt-1 max-h-72")}>
        <TableHead>
          <TableRow>
            <TableHeaderCell>Window</TableHeaderCell>
            <TableHeaderCell numeric>Delivered</TableHeaderCell>
            <TableHeaderCell numeric>Dead-lettered</TableHeaderCell>
            <TableHeaderCell numeric>Success rate</TableHeaderCell>
            <TableHeaderCell numeric>p50</TableHeaderCell>
            <TableHeaderCell numeric>p95</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody columnCount={COLUMNS} empty="No buckets in this window.">
          {buckets.map((bucket) => (
            <TableRow key={bucket.startMs}>
              <TableCell className="font-mono text-[12px] whitespace-nowrap tabular-nums">
                {formatBucketWindow(bucket)}
              </TableCell>
              <TableCell numeric>{formatCount(bucket.success)}</TableCell>
              <TableCell numeric>{formatCount(bucket.deadLetter)}</TableCell>
              {/* "—" for an empty bucket: a rate nobody earned is not 0%. */}
              <TableCell numeric>
                {bucket.successRate === null ? "—" : `${bucket.successRate.toFixed(1)}%`}
              </TableCell>
              <TableCell numeric>{formatLatency(bucket.p50LatencyMs)}</TableCell>
              <TableCell numeric>{formatLatency(bucket.p95LatencyMs)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </details>
  );
}
