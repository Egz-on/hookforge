import type { SelectHTMLAttributes } from "react";

import { cn } from "@/lib/utils/cn";

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  /** Ergonomic alias for `aria-invalid`; a directly-set `aria-invalid` wins. */
  invalid?: boolean;
}

/**
 * A native `<select>`, styled — not a Radix listbox, and that is the whole
 * decision worth recording.
 *
 * The two selects in the console (a three-value status filter, an endpoint
 * picker) are exactly what the platform control is good at: it is keyboard- and
 * screen-reader-complete for free, it renders as the OS picker on a phone, and
 * it costs no JavaScript. A custom listbox buys a matching caret and a styled
 * option list, and pays for it with roving focus, typeahead, virtualisation and
 * a popover layer to keep working — for a control with three options.
 *
 * The one thing the platform does not give is the arrow, because
 * `appearance-none` is needed to make the field match `Input`. It is drawn as a
 * background image built from `currentColor`, so it tracks the text colour in
 * both themes rather than being a second thing to theme.
 */
export function Select({
  invalid = false,
  className,
  "aria-invalid": ariaInvalid,
  children,
  ...props
}: SelectProps) {
  return (
    <select
      aria-invalid={ariaInvalid ?? (invalid || undefined)}
      className={cn(
        "border-hairline bg-raised block min-h-11 w-full rounded-[10px] border py-2.5 pr-9 pl-3.5",
        "text-text text-[14px]",
        "transition-[border-color,background-color] duration-150",
        "hover:border-muted",
        "disabled:cursor-not-allowed disabled:opacity-50",
        "aria-invalid:border-failed",
        // `appearance-none` removes the platform caret; this draws it back with
        // a token-free SVG whose stroke is `currentColor`, so it cannot drift
        // from the label beside it.
        "appearance-none bg-[length:16px] bg-[position:right_0.75rem_center] bg-no-repeat",
        "bg-[image:url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22currentColor%22 stroke-width=%222%22 stroke-linecap=%22round%22 stroke-linejoin=%22round%22><polyline points=%226 9 12 15 18 9%22/></svg>')]",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}
