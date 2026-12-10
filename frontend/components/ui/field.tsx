"use client";

import type { LabelHTMLAttributes, ReactNode } from "react";
import { useId } from "react";

import { cn } from "@/lib/utils/cn";

import { VisuallyHidden } from "./visually-hidden";

export interface LabelProps extends LabelHTMLAttributes<HTMLLabelElement> {
  required?: boolean;
}

export function Label({ required = false, className, children, ...props }: LabelProps) {
  return (
    <label className={cn("text-text text-[13px] font-medium", className)} {...props}>
      {children}
      {required ? (
        <>
          {/* The asterisk is a sighted-only convention, so it carries a spoken
              twin rather than relying on the control's `required` attribute —
              a field can be required by the server without being marked here. */}
          <span aria-hidden="true" className="text-accent-text">
            {" *"}
          </span>
          <VisuallyHidden>{" (required)"}</VisuallyHidden>
        </>
      ) : null}
    </label>
  );
}

/** The wiring `Field` hands to whatever control it wraps. */
export interface FieldControlProps {
  id: string;
  "aria-describedby": string | undefined;
  "aria-invalid": true | undefined;
}

export interface FieldProps {
  label: ReactNode;
  /** Static guidance. Always described, never a state. */
  help?: ReactNode;
  /** Blocking: sets `aria-invalid` on the control. */
  error?: ReactNode;
  /**
   * Non-blocking: described and announced, but the value is still submittable.
   * Phase 3's endpoint form carries its SSRF / private-range advisories here —
   * a loopback URL is suspicious, not invalid, and marking it `aria-invalid`
   * would tell a screen reader the form cannot be submitted when it can.
   */
  warning?: ReactNode;
  required?: boolean;
  className?: string;
  children: (control: FieldControlProps) => ReactNode;
}

/**
 * Composes label + control + help + error and owns the ids that tie them
 * together, because that wiring is exactly what gets forgotten at the call site.
 *
 * The control arrives as a render prop rather than a cloned child: `cloneElement`
 * types its extra props as `any` for an arbitrary `ReactElement`, so a misspelt
 * `aria-describedby` would compile and silently ship an unlabelled field. A
 * function argument is checked. It also keeps `Field` agnostic — a Select or
 * Textarea reuses this untouched.
 */
export function Field({
  label,
  help,
  error,
  warning,
  required = false,
  className,
  children,
}: FieldProps) {
  const baseId = useId();
  const controlId = `${baseId}-control`;
  const helpId = `${baseId}-help`;
  const errorId = `${baseId}-error`;
  const warningId = `${baseId}-warning`;

  const describedBy =
    [help ? helpId : null, error ? errorId : null, warning ? warningId : null]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={controlId} required={required}>
        {label}
      </Label>

      {children({
        id: controlId,
        "aria-describedby": describedBy,
        "aria-invalid": error ? true : undefined,
      })}

      {help ? (
        <p id={helpId} className="text-muted text-[13px]">
          {help}
        </p>
      ) : null}

      {/* The live region is mounted whether or not it has anything to say:
          assistive tech only announces changes *inside* a region it is already
          watching, so a region that appears together with its first message is
          routinely missed.

          Not `empty:hidden`, which resolves to `display: none` and takes the
          region back out of the accessibility tree — the same miss, one step
          later. The empty div is zero-height but still a flex item, so the
          parent's `gap-1.5` would add 6px of trailing space; the negative
          margin cancels exactly that, and only while there is nothing to say. */}
      <div aria-live="polite" className="flex flex-col gap-1 empty:-mt-1.5">
        {error ? (
          <p id={errorId} className="text-failed text-[13px]">
            {error}
          </p>
        ) : null}
        {warning ? (
          <p id={warningId} className="text-retrying text-[13px]">
            {warning}
          </p>
        ) : null}
      </div>
    </div>
  );
}
