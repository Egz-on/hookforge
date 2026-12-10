"use client";

import { useId } from "react";

import { Button, type ButtonSize } from "@/components/ui/button";

/**
 * The replay affordance, presentational only: it raises `onReplay` and renders
 * whatever pending state the caller reports back. The mutation, the confirm
 * dialog and the decision about *which* deliveries get this button all live a
 * layer up — which is what lets a table row and a detail header share it.
 */

export interface ReplayButtonProps {
  onReplay(): void;
  disabled?: boolean;
  /**
   * Why the button is disabled, when it is. Carried on a wrapping span rather
   * than the button because a disabled button drops pointer events (`disabled:
   * pointer-events-none`), so a `title` on the button itself would never show;
   * wired to AT through `aria-describedby`, because `title` alone is
   * hover-only and a keyboard user would get a dead control with no reason.
   */
  reason?: string;
  size?: ButtonSize;
  pending?: boolean;
  /** `ghost` in table rows, where a filled button per row would shout. */
  variant?: "secondary" | "ghost";
}

export function ReplayButton({
  onReplay,
  disabled = false,
  reason,
  size = "md",
  pending = false,
  variant = "secondary",
}: ReplayButtonProps) {
  const reasonId = useId();
  const explain = disabled && reason !== undefined;

  const button = (
    <Button
      variant={variant}
      size={size}
      loading={pending}
      disabled={disabled}
      onClick={onReplay}
      aria-describedby={explain ? reasonId : undefined}
    >
      Replay
    </Button>
  );

  if (!explain) return button;

  return (
    // `inline-flex` so the wrapper hugs the button — the `sm` size's 44px
    // hit-area pseudo-element anchors to the button's own `relative`, and a
    // block wrapper would stretch the title's hover zone across the row.
    <span title={reason} className="inline-flex">
      {button}
      <span id={reasonId} className="sr-only">
        {reason}
      </span>
    </span>
  );
}
