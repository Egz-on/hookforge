"use client";

import { formatDateTime, formatRelativeTime } from "@/lib/utils/format";

import { useNow } from "./use-now";

export interface TimeAgoProps {
  value: Date;
  className?: string;
  /**
   * The value is known to be in the past (an arrival, a failure). The shared
   * clock ticks every 30s, so something that happened since the last tick is
   * "newer than now" and would otherwise read "in 7 seconds"; this clamps it
   * to "now" until the next tick catches up. Leave it off for times that can
   * genuinely be ahead — a scheduled retry is "in 3 minutes".
   */
  past?: boolean;
}

/**
 * A timestamp, said the way a person reads one.
 *
 * `<time dateTime>` so the machine-readable instant travels with the prose, and
 * `title` so the exact moment is one hover away — a relative time is easier to
 * scan and strictly less precise, and an operator comparing two attempts
 * eventually wants the real clock.
 *
 * The absolute form is what renders on the server and on the first client pass,
 * because `useNow` starts at `0`: a relative time computed from a server clock
 * and re-computed from a browser clock is a hydration mismatch on every row that
 * shows one. One frame later the effect lands and it becomes "3 minutes ago".
 */
export function TimeAgo({ value, className, past = false }: TimeAgoProps) {
  const now = useNow();
  const absolute = formatDateTime(value);
  const shown = past && value.getTime() > now ? new Date(now) : value;

  return (
    <time dateTime={value.toISOString()} title={absolute} className={className}>
      {now === 0 ? absolute : formatRelativeTime(shown, now)}
    </time>
  );
}
