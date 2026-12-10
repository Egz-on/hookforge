import { cn } from "@/lib/utils/cn";

import type { ConnectionStatus } from "../hooks/use-connection-status";

/**
 * The stream's one-word state: a dot and the word beside it, never the dot
 * alone — amber "reconnecting" and green "live" are the same pill to a
 * red-green-blind reader, so the word is not removable.
 *
 * `role="status"` (a polite live region) because a transition here is worth
 * hearing exactly once: "reconnecting" while the numbers on screen quietly go
 * stale is precisely the situation a sighted user reads off the amber dot.
 * Polite is safe — the status changes on reconnect cycles, not per frame, so
 * it cannot flood a screen reader the way announcing the feed itself would.
 *
 * Presentational on purpose: the mapping from transport states to these three
 * words is `useConnectionStatus`'s, and the screen hands the result down — so
 * a story or a test can show all three without a socket existing.
 */

const DOT: Record<ConnectionStatus, string> = {
  live: "bg-success shadow-[0_0_10px_var(--status-success)]",
  // The blink is motion-gated by the stylesheet itself (`hf-blink` lives
  // behind `prefers-reduced-motion: no-preference`), so under reduced motion
  // the dot is simply steady — absence of animation, not an invisible pill.
  reconnecting: "bg-retrying hf-blink",
  offline: "bg-hairline",
};

const LABEL: Record<ConnectionStatus, string> = {
  live: "Live",
  reconnecting: "Reconnecting",
  offline: "Offline",
};

export interface ConnectionIndicatorProps {
  status: ConnectionStatus;
  className?: string;
}

export function ConnectionIndicator({ status, className }: ConnectionIndicatorProps) {
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn(
        "border-hairline text-muted inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-mono text-[11px] font-semibold tracking-[0.14em] uppercase",
        className,
      )}
    >
      {/* Hidden from assistive tech: it only repeats what the word says. */}
      <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", DOT[status])} />
      {LABEL[status]}
    </span>
  );
}
