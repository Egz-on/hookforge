"use client";

import * as PopoverPrimitive from "@radix-ui/react-popover";
import { createContext, useContext, useId, type ComponentProps } from "react";

import { cn } from "@/lib/utils/cn";

/**
 * Radix owns everything this primitive is bought for: anchored positioning that
 * flips and shifts away from a viewport edge, dismissal on outside pointer-down
 * and on Escape, and returning focus to the trigger on close. This file dresses
 * the surface and closes one gap Radix deliberately leaves open — see below.
 */

/**
 * The one behavioural addition. Radix gives the surface `role="dialog"` but no
 * name, so a screen reader announces "dialog" and nothing else. The trigger has
 * already said what this is ("Filter deliveries"), so the surface borrows its
 * label; a caller passing `aria-label`/`aria-labelledby` still wins.
 *
 * Two compositions this cannot cover, both of which need an explicit
 * `aria-label` on the content: a `PopoverAnchor` with no `PopoverTrigger` in the
 * tree, and an `asChild` trigger whose child sets its own `id` (Radix's Slot
 * gives the child precedence). Either leaves nothing at the borrowed id.
 */
const PopoverTriggerIdContext = createContext<string | undefined>(undefined);

export function Popover({ children, ...props }: ComponentProps<typeof PopoverPrimitive.Root>) {
  const triggerId = useId();
  return (
    <PopoverTriggerIdContext.Provider value={triggerId}>
      <PopoverPrimitive.Root {...props}>{children}</PopoverPrimitive.Root>
    </PopoverTriggerIdContext.Provider>
  );
}

export function PopoverTrigger(props: ComponentProps<typeof PopoverPrimitive.Trigger>) {
  const triggerId = useContext(PopoverTriggerIdContext);
  // `id` last, deliberately: the surface's `aria-labelledby` points here, so a
  // caller-supplied id would leave that reference dangling and the dialog
  // unnamed — strictly worse than the Radix default this exists to improve on.
  return <PopoverPrimitive.Trigger {...props} id={triggerId} />;
}

/** Anchors the popover to something other than its trigger (a table row, a chart point). */
export const PopoverAnchor = PopoverPrimitive.Anchor;
export const PopoverClose = PopoverPrimitive.Close;

export interface PopoverContentProps extends ComponentProps<typeof PopoverPrimitive.Content> {
  /** Drop the tail when the surface is wide enough that it reads as noise. */
  arrow?: boolean;
}

export function PopoverContent({
  align = "center",
  sideOffset = 8,
  collisionPadding = 12,
  arrow = true,
  className,
  children,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  ...props
}: PopoverContentProps) {
  const triggerId = useContext(PopoverTriggerIdContext);

  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : (ariaLabelledBy ?? triggerId)}
        className={cn(
          // `--raised` rather than `--panel`: a popover floats above whatever it
          // was opened from, and on a panel-coloured page a panel-coloured
          // popover would read as part of the page rather than over it.
          "border-hairline bg-raised z-50 w-72 max-w-[calc(100vw-1.5rem)] rounded-xl border p-4",
          "text-muted shadow-panel text-[13px] leading-[1.6]",
          // Grows out of its trigger, like the dropdown: Radix writes the origin
          // from the *resolved* side and align, so a popover that flipped after
          // a collision still grows from the right place.
          "origin-[var(--radix-popover-content-transform-origin)]",
          "motion-safe:transition-[opacity,scale] motion-safe:duration-150 motion-safe:ease-[var(--ease-out)]",
          "motion-safe:starting:scale-95 motion-safe:starting:opacity-0",
          "hf-exit-pop",
          className,
        )}
        {...props}
      >
        {children}
        {/* Filled, not stroked: Radix draws the tail as a single polygon, so a
            border would also trace the edge sitting flush against the surface.
            A tail missing its 1px outline is far less visible than that seam. */}
        {arrow ? <PopoverPrimitive.Arrow width={14} height={7} className="fill-raised" /> : null}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  );
}
