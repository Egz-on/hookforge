import type { HTMLAttributes, ReactNode } from "react";

import type { DeliveryState } from "@/lib/domain/types";
import { cn } from "@/lib/utils/cn";

/**
 * A headline number in a panel: label above, value in `tabular-nums` below, an
 * optional qualifier beside it. The dashboard's success-rate / in-retry /
 * dead-letter row and the analytics header are the same component with
 * different words, which is the point — a "tile" is a unit of vocabulary, not
 * a layout each page reinvents.
 *
 * `status` paints a thin accent bar keyed to the delivery-state tokens. It is
 * an *accent*, not the information: the label carries the meaning, so a tile
 * without one is the neutral default rather than an error. `value` is a
 * ReactNode because "—" (no data yet) is a legitimate value — the null case
 * belongs to the caller, who knows *why* it is null.
 */

export type StatTileStatus = Extract<DeliveryState, "success" | "retrying" | "dead_letter">;

const STATUS_BAR: Record<StatTileStatus, string> = {
  success: "bg-success",
  retrying: "bg-retrying",
  dead_letter: "bg-failed",
};

export interface StatTileProps extends HTMLAttributes<HTMLElement> {
  label: string;
  value: ReactNode;
  /** A short qualifier after the value — a unit ("ms"), a delta, a window ("24h"). */
  hint?: ReactNode;
  status?: StatTileStatus;
}

export function StatTile({ label, value, hint, status, className, ...rest }: StatTileProps) {
  return (
    <div
      className={cn(
        "border-hairline bg-panel relative overflow-hidden rounded-[14px] border px-5 py-4",
        className,
      )}
      {...rest}
    >
      {status ? (
        <span
          aria-hidden="true"
          className={cn("absolute inset-y-0 left-0 w-[3px]", STATUS_BAR[status])}
        />
      ) : null}
      <p className="text-muted text-[12px] font-semibold tracking-[0.02em] uppercase">{label}</p>
      <p className="mt-1.5 flex items-baseline gap-1.5">
        <span className="text-text font-mono text-[24px] leading-tight font-semibold tabular-nums">
          {value}
        </span>
        {hint ? <span className="text-faint text-[12px]">{hint}</span> : null}
      </p>
    </div>
  );
}

export interface StatTileRowProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode;
}

/** The tiles' shelf: an even grid that wraps to one column on narrow screens. */
export function StatTileRow({ children, className, ...rest }: StatTileRowProps) {
  return (
    <div className={cn("grid gap-3 sm:grid-cols-2 lg:grid-cols-4", className)} {...rest}>
      {children}
    </div>
  );
}
