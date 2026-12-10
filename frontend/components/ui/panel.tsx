import type { ElementType, HTMLAttributes, ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

export type PanelVariant = "panel" | "raised";

/**
 * The two surfaces are a depth pair, not two colours: `panel` sits *on* the ink
 * and is the console's default ground, `raised` sits on a panel and is the only
 * one that earns a shadow. Giving the flat variant a shadow too would flatten
 * the hierarchy — everything would read as floating, so nothing would.
 */
const VARIANT: Record<PanelVariant, string> = {
  panel: "bg-panel",
  raised: "bg-raised shadow-panel",
};

/** Header and footer are chrome; the hairline is what separates them from content. */
const SLOT = "border-hairline bg-[color-mix(in_srgb,var(--hairline)_26%,transparent)] px-5 py-3";

export interface PanelProps extends HTMLAttributes<HTMLElement> {
  /** Render as a landmark (`section`, `article`, `aside`) when the panel is one. */
  as?: ElementType;
  variant?: PanelVariant;
  header?: ReactNode;
  footer?: ReactNode;
  /**
   * The body is padded by default, which is wrong for the one case that matters
   * — a full-bleed `Table` — so the padding is overridable without reaching for
   * a wrapper element.
   */
  bodyClassName?: string;
}

export function Panel({
  as: Tag = "div",
  variant = "panel",
  header,
  footer,
  bodyClassName,
  className,
  children,
  ...props
}: PanelProps) {
  return (
    <Tag
      className={cn(
        "border-hairline overflow-hidden rounded-[14px] border",
        VARIANT[variant],
        className,
      )}
      {...props}
    >
      {header ? (
        <div className={cn(SLOT, "text-text border-b text-[13px] font-semibold")}>{header}</div>
      ) : null}

      <div className={cn("px-5 py-4", bodyClassName)}>{children}</div>

      {footer ? <div className={cn(SLOT, "text-muted border-t text-[12px]")}>{footer}</div> : null}
    </Tag>
  );
}
