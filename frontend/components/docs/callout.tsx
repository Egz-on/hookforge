import type { ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

/**
 * Admonition — the MDX replacement for MkDocs' `!!! note|info|warning|danger`
 * blocks. Kind maps to the delivery-state palette the rest of the console
 * already speaks: informational blue, accent cyan, retrying amber, failed red.
 */
export type CalloutKind = "note" | "info" | "warning" | "danger";

const KIND_LABEL: Record<CalloutKind, string> = {
  note: "Note",
  info: "Info",
  warning: "Warning",
  danger: "Danger",
};

/**
 * Border takes the fill token (judged as a bar against the page); the label
 * takes the `-text` variant where one exists (judged as text on the surface) —
 * the same fill-vs-text split the token table draws.
 */
const KIND_CLASS: Record<CalloutKind, { border: string; label: string }> = {
  note: { border: "border-l-pending", label: "text-pending-text" },
  info: { border: "border-l-accent", label: "text-accent-text" },
  warning: { border: "border-l-retrying", label: "text-retrying-text" },
  danger: { border: "border-l-failed", label: "text-failed-text" },
};

export interface CalloutProps {
  kind?: CalloutKind;
  /** Optional heading; MkDocs' titled admonitions carry it over as a string. */
  title?: string;
  children?: ReactNode;
  className?: string;
}

export function Callout({ kind = "note", title, children, className }: CalloutProps) {
  const classes = KIND_CLASS[kind];
  return (
    <aside
      aria-label={title ?? KIND_LABEL[kind]}
      className={cn(
        "doc-callout bg-panel border-hairline my-5 rounded-r-[11px] border border-l-2 py-3.5 pr-4 pl-4.5",
        classes.border,
        className,
      )}
    >
      <p
        className={cn(
          "mb-1.5 font-mono text-[11.5px] font-semibold tracking-[0.14em]",
          classes.label,
        )}
      >
        {KIND_LABEL[kind].toUpperCase()}
        {title ? (
          <span className="text-muted ml-2 font-sans tracking-normal normal-case">{title}</span>
        ) : null}
      </p>
      <div className="text-muted text-[14.5px] leading-[1.65] [&>p]:my-1.5">{children}</div>
    </aside>
  );
}
