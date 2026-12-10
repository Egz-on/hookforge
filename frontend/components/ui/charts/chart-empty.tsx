import type { ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

import { EmptyState } from "../empty-state";

/**
 * The chart region with nothing to plot. Quieter than the full-page
 * `EmptyState` compositions on purpose — an empty hour is a normal reading on
 * a healthy workspace, not a problem to dramatise — but it is still the same
 * component, so the copy, the measure and the focusable action all follow the
 * one set of rules.
 */

export interface ChartEmptyProps {
  /** A real control ("Widen the range") — the only route out of an empty window. */
  action?: ReactNode;
  className?: string;
}

export function ChartEmpty({ action, className }: ChartEmptyProps) {
  return (
    <EmptyState
      title="No completed deliveries in this window"
      description="Only outcomes are plotted — deliveries still pending or in backoff appear once they land. A wider range may catch some."
      action={action}
      className={cn("py-9", className)}
    />
  );
}
