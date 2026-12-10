"use client";

import { Button } from "@/components/ui/button";

import type { BulkReplayOutcome, BulkReplayProgress } from "../hooks/use-bulk-replay";

/**
 * The selection's control surface, in three tenses: what is selected, what is
 * being replayed, what happened. One bar rather than three components because
 * the states are exclusive and the bar's position is the one thing that must
 * not change between them — sticky above the table, so a selection made two
 * screens down still has its actions in view.
 *
 * The changing line lives in a single `role="status"` element: progress and the
 * final summary announce politely to a screen reader without stealing focus,
 * which is exactly the profile of "2 of 5 done" — worth hearing, not worth
 * interrupting for.
 *
 * Presentational throughout. The counts arrive as props and the confirm step
 * lives in the screen; this bar never knows a mutation exists.
 */

export interface BulkReplayBarProps {
  count: number;
  onReplayAll(): void;
  onClear(): void;
  /** `null` before a run; survives completion so the summary can render. */
  progress: BulkReplayProgress | null;
  outcomes: readonly BulkReplayOutcome[];
}

/** Ordered by how actionable the failure is to the person reading the bar. */
const FAILURE_LABELS = [
  ["not_replayable", "not replayable"],
  ["not_found", "not found"],
  ["forbidden", "not allowed"],
  ["failed", "failed"],
] as const;

function summaryLine(outcomes: readonly BulkReplayOutcome[]): string {
  const total = outcomes.length;
  const replayed = outcomes.filter((outcome) => outcome.result === "replayed").length;

  const parts = [`Replayed ${replayed} of ${total}`];
  for (const [result, label] of FAILURE_LABELS) {
    const count = outcomes.filter((outcome) => outcome.result === result).length;
    if (count > 0) parts.push(`${count} ${label}`);
  }

  return parts.join(" · ");
}

export function BulkReplayBar({
  count,
  onReplayAll,
  onClear,
  progress,
  outcomes,
}: BulkReplayBarProps) {
  const running = progress !== null && progress.done < progress.total;
  const finished = progress !== null && !running && outcomes.length > 0;

  return (
    <div
      /* The confirm dialog's focus-restore fallback: when it closes, its
         opener (the "Replay N deliveries" button below) is already disabled by
         the running fan-out, so the dialog walks up to this container instead
         of dropping a keyboard user on <body>. `tabIndex={-1}` makes it
         programmatically focusable without joining the tab order. */
      data-dialog-focus-fallback=""
      tabIndex={-1}
      // A floating pill in the Stream language: translucent over the rows it
      // stays above, and it arrives (it appears on the first tick of a
      // selection) by settling down from just above its place — `starting:`
      // is the frame before it mounts, so there is no JS and no flash.
      className="border-hairline shadow-panel sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-[color-mix(in_srgb,var(--raised)_88%,transparent)] px-4 py-2.5 backdrop-blur-md motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:ease-[var(--ease-out)] motion-safe:starting:-translate-y-1.5 motion-safe:starting:opacity-0"
    >
      {/* Named, because Radix toasts also announce from a `role="status"`
          region: without a label the two are indistinguishable to a rotor —
          and to a test. */}
      <p role="status" aria-label="Selection status" className="text-text text-[14px]">
        {running ? (
          // `done + 1` is the item under way: "Replaying 2 of 5" while the
          // first has settled reads as live work, where "1 of 5" reads as stuck.
          `Replaying ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`
        ) : finished ? (
          summaryLine(outcomes)
        ) : (
          <>
            <span className="font-mono tabular-nums">{count}</span>
            {count === 1 ? " delivery selected" : " deliveries selected"}
          </>
        )}
      </p>

      <div className="flex flex-wrap items-center gap-2.5">
        {finished ? (
          <Button variant="ghost" size="sm" onClick={onClear}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" size="sm" onClick={onClear} disabled={running}>
              Clear
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={onReplayAll}
              disabled={running || count === 0}
              loading={running}
            >
              {count === 1 ? "Replay 1 delivery" : `Replay ${count} deliveries`}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
