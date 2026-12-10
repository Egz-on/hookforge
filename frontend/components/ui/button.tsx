import type { ButtonHTMLAttributes, ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

import { Spinner } from "./spinner";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

/**
 * Each variant is a *pairing*, not a colour: the fill token and the ink token
 * were checked together in both themes. `--accent-ink` (cream) on the oxblood
 * fill; `--secondary-ink` on the inverted editorial pill, which is ink on Paper
 * and cream on Ink; `--danger-ink` because the failed red flips which ink wins
 * between themes.
 */
const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-accent text-accent-ink hover:brightness-110",
  secondary: "bg-secondary text-secondary-ink hover:brightness-110",
  ghost: "border border-hairline bg-transparent text-text hover:border-accent hover:bg-panel",
  danger: "bg-failed text-danger-ink hover:brightness-110",
};

const SIZE: Record<ButtonSize, string> = {
  sm: "h-[38px] gap-1.5 rounded-[9px] px-3.5 text-[13px]",
  md: "h-11 gap-2 rounded-[10px] px-[18px] text-[14px]",
  lg: "h-[50px] gap-2 rounded-xl px-6 text-[15px]",
};

/**
 * `sm` is 38px tall for density, but a 38px tap target misses the 44px rule the
 * design system committed to. The pseudo-element extends the *hit* area to 44px
 * without moving a visible pixel — layout stays dense, thumbs still land.
 *
 * Exported for `LinkButton`, which has the same `sm` and the same rule; the
 * host element must be `relative` for the pseudo-element to anchor.
 */
export const SM_TARGET =
  "after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  leadingIcon,
  trailingIcon,
  disabled,
  className,
  children,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      // A submit-by-default button inside an unrelated form is a classic bug;
      // opting *into* submit is the safer direction.
      type={type}
      // Busy, not gone: `aria-busy` lets a screen reader announce the wait while
      // `disabled` blocks the double-submit the spinner is there to prevent.
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={cn(
        "relative inline-flex cursor-pointer items-center justify-center font-semibold whitespace-nowrap",
        // Press feedback plus the colour/border/brightness hover, as one
        // transition list (globals.css) — a `transition-*` utility here would
        // replace it.
        "hf-press",
        "disabled:pointer-events-none disabled:opacity-50",
        VARIANT[variant],
        SIZE[size],
        size === "sm" && SM_TARGET,
        className,
      )}
      {...props}
    >
      {loading ? <Spinner size={size} label={null} /> : leadingIcon}
      {children}
      {loading ? null : trailingIcon}
    </button>
  );
}
