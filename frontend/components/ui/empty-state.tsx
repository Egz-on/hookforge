import type { ElementType, HTMLAttributes, ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

/** `title`/`children` are re-declared below; the DOM meanings would be misleading. */
export interface EmptyStateProps extends Omit<HTMLAttributes<HTMLElement>, "title" | "children"> {
  /** Decorative; the title carries the meaning, so it is hidden from screen readers. */
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  /**
   * A real focusable control — a `Button`, a `LinkButton`, an `<a>`. An empty
   * state is usually the only route out of itself, so the way forward has to be
   * reachable by keyboard; a styled `<div>` with an onClick is not.
   */
  action?: ReactNode;
  /**
   * B5: icon, title, description and action rise in 40ms apart. Opt-in, for
   * first-run surfaces only (no endpoints yet, no API keys yet), which are seen
   * a handful of times. An empty *result* (a filter matching nothing, a chart
   * window with no data, an error or permission state, anything inside tab
   * content that remounts on every switch) stays still. Mount-only by
   * construction: it's `@starting-style`, which applies when an element is
   * inserted and never on a re-render.
   */
  entrance?: boolean;
  /** `section` when the empty state stands for a labelled region of the page. */
  as?: ElementType;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  entrance = false,
  as: Tag = "div",
  className,
  ...props
}: EmptyStateProps) {
  return (
    <Tag
      className={cn(
        "flex flex-col items-center gap-3.5 px-6 py-12 text-center",
        entrance && "hf-empty-enter",
        className,
      )}
      {...props}
    >
      {icon ? (
        <span
          aria-hidden="true"
          className="border-hairline bg-raised text-accent-text grid size-[42px] place-items-center rounded-[11px] border"
        >
          {icon}
        </span>
      ) : null}

      {/* A `<p>` rather than a heading: the level would depend on where the empty
          state is mounted, and a guessed level breaks heading order for everyone
          navigating by headings. */}
      <p className="font-display text-text text-[17px] font-semibold">{title}</p>

      {/* The measure sits on the prose rather than the container, so a caller can
          stretch this across a wide table without the sentence going unreadable. */}
      {description ? (
        <p className="text-muted max-w-[42ch] text-[14px] leading-relaxed">{description}</p>
      ) : null}

      {action ? <div className="mt-1">{action}</div> : null}
    </Tag>
  );
}
