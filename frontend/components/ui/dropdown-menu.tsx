"use client";

import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils/cn";

/**
 * Radix owns everything this primitive is bought for: the menu keyboard model
 * (arrow roving with wraparound, Home/End, typeahead), the modal focus trap,
 * dismissal on Escape and on outside pointer-down, and focus returning to the
 * trigger on close.
 *
 * Unlike `popover.tsx` there is no naming gap to close here — `Menu.Content`
 * already points its `aria-labelledby` at the trigger's generated id, so the
 * surface is announced by whatever named the button. What is left is the skin,
 * plus the one composition Radix leaves to the caller: a `RadioItem` without an
 * `ItemIndicator` renders as `menuitemradio` with nothing on screen saying which
 * one is checked, so `DropdownMenuRadioItem` bakes the tick in.
 */

export const DropdownMenu = DropdownMenuPrimitive.Root;
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;
export const DropdownMenuGroup = DropdownMenuPrimitive.Group;
export const DropdownMenuRadioGroup = DropdownMenuPrimitive.RadioGroup;

export function DropdownMenuContent({
  align = "end",
  sideOffset = 8,
  collisionPadding = 12,
  className,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          // `--raised` rather than `--panel`, same reasoning as the popover: a
          // menu floats above whatever opened it, and the shell chrome it opens
          // from is already `--panel`.
          "border-hairline bg-raised shadow-panel z-50 min-w-[220px] rounded-xl border p-1.5",
          // A menu near the bottom of the viewport gets shorter rather than
          // clipped; Radix measures the space it actually resolved to.
          "max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto",
          // Radix writes the origin from the *resolved* side and align, so the
          // menu still grows out of its trigger after a collision flip — a fixed
          // `origin-top` would make a flipped menu appear to grow away from it.
          "origin-[var(--radix-dropdown-menu-content-transform-origin)]",
          // `starting:` is the entrance state, so reduced motion is the absence
          // of a rule rather than an override that could strand it at opacity 0.
          "motion-safe:transition-[opacity,scale] motion-safe:duration-150 motion-safe:ease-[var(--ease-out)]",
          "motion-safe:starting:scale-95 motion-safe:starting:opacity-0",
          // Leaves the way it came: back toward its trigger, through the same
          // origin (globals.css, keyed to Radix's `data-state="closed"`).
          "hf-exit-pop",
          className,
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

export type DropdownMenuItemTone = "default" | "danger";

/**
 * `min-h-11`, not `h-11`: an item whose label wraps on a narrow viewport must
 * grow rather than overflow, and 44px is the floor the design system committed
 * to for anything a thumb has to hit.
 */
const ITEM_BASE =
  "relative flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 text-[13px] font-medium select-none transition-colors duration-150 data-[disabled]:pointer-events-none data-[disabled]:opacity-50";

/**
 * A destructive item needs its token in *both* the resting and the highlighted
 * state — expressed as a `className` at each call site, one of the two is what
 * gets forgotten, and the item turns grey the moment it is hovered.
 */
const ITEM_TONE: Record<DropdownMenuItemTone, string> = {
  default: "text-muted data-[highlighted]:bg-panel data-[highlighted]:text-text",
  danger: "text-failed-text data-[highlighted]:bg-panel data-[highlighted]:text-failed-text",
};

export interface DropdownMenuItemProps extends ComponentProps<typeof DropdownMenuPrimitive.Item> {
  tone?: DropdownMenuItemTone;
}

export function DropdownMenuItem({ tone = "default", className, ...props }: DropdownMenuItemProps) {
  return (
    <DropdownMenuPrimitive.Item className={cn(ITEM_BASE, ITEM_TONE[tone], className)} {...props} />
  );
}

export function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.RadioItem>) {
  return (
    <DropdownMenuPrimitive.RadioItem
      className={cn(ITEM_BASE, ITEM_TONE.default, "pl-8", className)}
      {...props}
    >
      {/* Absolutely placed, and the padding is reserved on every item: an inline
          indicator would start the checked label further right than the others,
          so the list shuffles sideways each time the selection moves. */}
      <DropdownMenuPrimitive.ItemIndicator className="text-accent-text absolute left-2.5">
        <CheckIcon />
      </DropdownMenuPrimitive.ItemIndicator>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  );
}

export function DropdownMenuLabel({
  className,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Label>) {
  return (
    <DropdownMenuPrimitive.Label
      className={cn("text-faint px-2.5 pt-1.5 pb-1 text-[11px] font-semibold", className)}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({
  className,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      // Negative inline margin so the rule spans the full surface rather than
      // stopping short at the content padding, which reads as a broken line.
      className={cn("bg-hairline -mx-1.5 my-1.5 h-px", className)}
      {...props}
    />
  );
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-3.5"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <path
        d="M3 8.5l3.2 3.2L13 5"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
