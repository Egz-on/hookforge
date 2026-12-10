import { cn } from "@/lib/utils/cn";

export type SkeletonVariant = "line" | "block" | "circle";

/**
 * The shimmer is a pulse on a hairline-tinted fill rather than a moving gradient:
 * a gradient sweep needs a hard-coded colour stop, and the only legal colour
 * source is a token. `motion-safe:` means reduced motion is the *absence* of the
 * animation rule — the placeholder can never be stranded mid-fade at opacity 0,
 * which is the failure mode of the `animation: none` override it replaces.
 */
const BASE =
  "block bg-[color-mix(in_srgb,var(--hairline)_70%,transparent)] motion-safe:animate-pulse";

const VARIANT: Record<SkeletonVariant, string> = {
  line: "h-3 rounded-full",
  block: "h-24 w-full rounded-[12px]",
  circle: "size-10 rounded-full",
};

export interface SkeletonProps {
  variant?: SkeletonVariant;
  /** Paragraph height, for `line` only; `block` and `circle` are single shapes. */
  lines?: number;
  className?: string;
}

/**
 * Decorative by definition — it stands for content that has not arrived, so it
 * has nothing to announce. It is hidden from the accessibility tree and the
 * region that owns it (a `role="status"`, an `aria-busy` panel) does the
 * announcing; two announcements for one wait is worse than none.
 */
export function Skeleton({ variant = "line", lines = 1, className }: SkeletonProps) {
  const count = variant === "line" ? Math.max(1, Math.trunc(lines)) : 1;

  if (count === 1) {
    return (
      <span
        aria-hidden="true"
        className={cn(BASE, VARIANT[variant], variant === "line" && "w-full", className)}
      />
    );
  }

  return (
    <span aria-hidden="true" className={cn("flex flex-col gap-2.5", className)}>
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          className={cn(
            BASE,
            VARIANT.line,
            // A ragged last line reads as prose; a block of equal bars reads as a
            // table and sets the wrong expectation for what is loading.
            index === count - 1 ? "w-3/5" : "w-full",
          )}
        />
      ))}
    </span>
  );
}
