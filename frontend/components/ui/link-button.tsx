import type { AnchorHTMLAttributes } from "react";

import { cn } from "@/lib/utils/cn";

import { SM_TARGET } from "./button";

/**
 * Because the accent is a light cyan, the primary button's text is dark ink
 * (`--accent-ink`), never white — that pairing is what keeps it readable.
 */

type Variant = "primary" | "secondary";
type Size = "sm" | "md" | "lg";

const SIZE: Record<Size, string> = {
  sm: "h-[38px] px-4 rounded-[9px] text-[14px]",
  md: "h-12 px-[22px] rounded-[11px] text-[15px]",
  lg: "h-[50px] px-6 rounded-xl text-[15px]",
};

const GLOW: Record<Size, string> = {
  sm: "shadow-[0_8px_20px_-10px_var(--accent)]",
  md: "shadow-[0_14px_30px_-12px_var(--accent)]",
  lg: "shadow-[0_16px_34px_-12px_var(--accent)]",
};

const VARIANT: Record<Variant, string> = {
  // The lift is pointer-only: a touch "hover" fires on tap and would leave the
  // button hanging a pixel up after the finger lifts.
  primary: "bg-accent text-accent-ink pointer-fine:hover:-translate-y-px",
  secondary: "border border-hairline text-text hover:border-accent",
};

// `SM_TARGET` is shared from `button.tsx`: same 38px `sm`, same 44px rule — the
// marketing header ships a `sm` link button, so without it the landing page
// misses the tap-target rule on a phone.

export interface LinkButtonProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  variant?: Variant;
  size?: Size;
  /** Secondary buttons sit on `--panel` in the hero and on nothing in the CTA. */
  filled?: boolean;
}

export function LinkButton({
  variant = "primary",
  size = "md",
  filled = true,
  className,
  children,
  ...props
}: LinkButtonProps) {
  const surface = variant === "secondary" ? (filled ? "bg-panel" : "bg-transparent") : GLOW[size];

  return (
    <a
      // `cn`, not a template literal: a caller's `px-8` has to beat `SIZE[size]`
      // by intent rather than by whichever utility Tailwind happens to emit last.
      className={cn(
        // `hf-press` is the press (scale 0.97) plus the lift and colour
        // transitions on the strong curve. `hover:opacity-100` opts out of the
        // global link dim: a call to action brightens or lifts on hover, it
        // never fades.
        "hf-press relative inline-flex items-center gap-2 font-semibold whitespace-nowrap hover:opacity-100",
        SIZE[size],
        VARIANT[variant],
        surface,
        size === "sm" && SM_TARGET,
        className,
      )}
      {...props}
    >
      {children}
    </a>
  );
}
