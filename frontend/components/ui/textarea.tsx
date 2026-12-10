import type { TextareaHTMLAttributes } from "react";

import { cn } from "@/lib/utils/cn";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Ergonomic alias for `aria-invalid`; a directly-set `aria-invalid` wins. */
  invalid?: boolean;
  /**
   * Monospaced with tabs sized for code. The JSON payload editor is the only
   * caller that wants it, and it wants it badly enough that eyeballing a class
   * at the call site would eventually produce two different code fields.
   */
  code?: boolean;
}

/**
 * The multi-line twin of `Input`, sharing its border, its focus treatment and
 * its `aria-invalid` styling so a form does not have two visual languages.
 *
 * `field-sizing-content` lets the box grow with what is typed where the browser
 * supports it, with `rows` as the floor everywhere else — a JSON payload editor
 * that stays four lines tall while the payload is twenty is a scroll bar where a
 * bigger box would do.
 *
 * Deliberately not a code editor. A textarea plus `JSON.parse` covers the whole
 * job here; a syntax-highlighting editor is several hundred kilobytes shipped to
 * every console user so that one panel can colour its braces.
 */
export function Textarea({
  invalid = false,
  code = false,
  rows = 6,
  className,
  "aria-invalid": ariaInvalid,
  ...props
}: TextareaProps) {
  return (
    <textarea
      rows={rows}
      aria-invalid={ariaInvalid ?? (invalid || undefined)}
      className={cn(
        "border-hairline bg-raised block w-full rounded-[10px] border px-3.5 py-2.5",
        "text-text placeholder:text-faint text-[14px]",
        "transition-[border-color,background-color] duration-150",
        "hover:border-muted",
        "disabled:cursor-not-allowed disabled:opacity-50",
        "aria-invalid:border-failed",
        "field-sizing-content",
        code && "font-mono text-[13px] leading-relaxed [tab-size:2]",
        className,
      )}
      {...props}
    />
  );
}
