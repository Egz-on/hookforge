import { cn } from "@/lib/utils/cn";

import { VisuallyHidden } from "./visually-hidden";

const SIZE = {
  sm: "size-3.5 border-[1.5px]",
  md: "size-4 border-2",
  lg: "size-5 border-2",
} as const;

export interface SpinnerProps {
  size?: keyof typeof SIZE;
  /** Announced to screen readers; pass `null` when a parent already announces. */
  label?: string | null;
  className?: string;
}

/**
 * `currentColor` on purpose: the spinner inherits whatever the surface it lands
 * on has already resolved, so it needs no variant of its own and can never
 * disagree with its button's foreground in either theme.
 */
export function Spinner({ size = "md", label = "Loading", className }: SpinnerProps) {
  return (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "inline-block shrink-0 rounded-full border-current border-t-transparent",
          "motion-safe:animate-spin",
          SIZE[size],
          className,
        )}
      />
      {label === null ? null : <VisuallyHidden>{label}</VisuallyHidden>}
    </>
  );
}
