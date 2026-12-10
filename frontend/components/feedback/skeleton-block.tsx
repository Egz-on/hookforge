import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils/cn";

/**
 * The loading state, composed once.
 *
 * `Skeleton` is a shape; these are the two arrangements the console actually
 * waits in — a list of rows, and a panel of them. They live here rather than
 * being retyped in each `loading.tsx` because a placeholder only pays for itself
 * if it matches the layout it stands in for: the moment one route invents its own
 * row height, the real content lands and the page jumps.
 *
 * Both are hidden from assistive technology, exactly as `skeleton.tsx` documents.
 * The announcing belongs to the region that owns them — a `role="status"` with an
 * `aria-busy` — because that region knows *what* is loading, and two things
 * announcing one wait is worse than neither.
 */

export interface SkeletonRowsProps {
  rows?: number;
  className?: string;
}

/**
 * A table or list before it arrives: an avatar-sized mark, a ragged label, and a
 * right-aligned stub where a status or a timestamp will be. Shaped rather than
 * uniform, because a stack of equal bars reads as prose and sets the wrong
 * expectation for what is coming.
 */
export function SkeletonRows({ rows = 4, className }: SkeletonRowsProps) {
  // Zero rows would render an invisible nothing where a wait should be visible,
  // and a fractional count would throw in `Array.from`.
  const count = Math.max(1, Math.trunc(rows));

  return (
    <div aria-hidden="true" className={cn("flex flex-col gap-5", className)}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex items-center gap-4">
          <Skeleton variant="circle" className="size-8 shrink-0" />
          <Skeleton className="w-2/5" />
          <Skeleton className="ml-auto w-16 shrink-0" />
        </div>
      ))}
    </div>
  );
}

export interface SkeletonPanelProps {
  rows?: number;
  /** The panel's title bar. Off when the surrounding page already names the region. */
  header?: boolean;
  className?: string;
}

/**
 * The whole surface, chrome included. `aria-hidden` sits on the `Panel` and not
 * only on the rows inside it: the header slot is a hairline-separated region of
 * its own, and hiding the leaves would leave the frame exposed as an empty group
 * a screen reader still has to walk past.
 */
export function SkeletonPanel({ rows = 4, header = true, className }: SkeletonPanelProps) {
  return (
    <Panel
      aria-hidden="true"
      header={header ? <Skeleton className="w-32" /> : undefined}
      className={className}
    >
      <SkeletonRows rows={rows} />
    </Panel>
  );
}
