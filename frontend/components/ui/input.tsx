import type { InputHTMLAttributes } from "react";

import { cn } from "@/lib/utils/cn";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Ergonomic alias for `aria-invalid`; a directly-set `aria-invalid` wins. */
  invalid?: boolean;
}

/**
 * One element for every textual `type` — the native input already handles
 * password masking, numeric keypads and date pickers, and reimplementing any of
 * that is how a field stops being usable on a phone.
 *
 * The invalid state is styled off `aria-invalid` rather than a class, so the
 * border and the accessibility tree cannot drift apart: there is no way to look
 * wrong without announcing wrong.
 */
export function Input({
  invalid = false,
  type = "text",
  className,
  "aria-invalid": ariaInvalid,
  ...props
}: InputProps) {
  return (
    <input
      type={type}
      aria-invalid={ariaInvalid ?? (invalid || undefined)}
      className={cn(
        "border-hairline bg-raised block min-h-11 w-full rounded-[10px] border px-3.5 py-2.5",
        "text-text placeholder:text-faint text-[14px]",
        "transition-[border-color,background-color] duration-150",
        "hover:border-muted",
        "disabled:cursor-not-allowed disabled:opacity-50",
        "aria-invalid:border-failed",
        // A number that changes width as you type reads as a jitter, not a value.
        type === "number" && "font-mono tabular-nums",
        className,
      )}
      {...props}
    />
  );
}
