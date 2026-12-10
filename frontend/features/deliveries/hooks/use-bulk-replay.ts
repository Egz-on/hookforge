"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import { analyticsKeys } from "@/features/analytics/keys";
import { useToast, type ToastOptions } from "@/features/toast/hooks/use-toast";
import { getWorkspaceVersion } from "@/lib/api/active-workspace";
import { replayDelivery } from "@/lib/api/deliveries";
import { normalizeError } from "@/lib/api/errors";

import { deliveryKeys } from "../keys";

/**
 * Bulk replay as a client-side fan-out, because the contract offers nothing
 * better: there is no `POST /deliveries/replay` batch endpoint (faza4.md §F
 * records the decision), so "replay these five" can only be five requests.
 *
 * The consequences of that shape are the design:
 *
 * - **A concurrency cap of 4.** An unbounded `Promise.all` over a fifty-row
 *   selection is fifty simultaneous requests from one browser — a self-inflicted
 *   429 against our own rate limit, and a worst case for the engine's queue.
 *   Four keeps the batch brisk without being a stampede.
 * - **Per-item outcomes, never an abort.** Each request stands alone on the
 *   server, so a mid-batch 409 aborting the rest would strand deliveries in an
 *   "asked? not asked?" state the UI cannot represent. Every id gets exactly one
 *   outcome, and the summary names the failures instead of hiding the successes.
 * - **One reconcile at the end.** Invalidation per item would refetch the list
 *   up to N times mid-batch, each refetch racing the next clone into view; the
 *   namespace is swept once, when the answer is complete.
 *
 * Not `useMutation`: a mutation models one request's lifecycle, and grafting a
 * worker pool onto it means fighting its state machine. The hook owns its own
 * three pieces of state and commits them per settled item (functional updates,
 * so overlapping workers never lose each other's writes).
 */

export type BulkReplayResultKind =
  "replayed" | "not_replayable" | "not_found" | "forbidden" | "failed";

export interface BulkReplayOutcome {
  readonly deliveryId: string;
  readonly result: BulkReplayResultKind;
}

export interface BulkReplayProgress {
  readonly done: number;
  readonly total: number;
}

export interface UseBulkReplayResult {
  run(ids: readonly string[]): void;
  isRunning: boolean;
  /** `null` before the first run and after `reset()`; survives completion so a summary can render. */
  progress: BulkReplayProgress | null;
  outcomes: readonly BulkReplayOutcome[];
  reset(): void;
}

const CONCURRENCY = 4;

const NONE: readonly BulkReplayOutcome[] = [];

/** The same kind → sentence mapping the single-replay hook makes, minus the prose. */
function resultOf(cause: unknown): BulkReplayResultKind {
  switch (normalizeError(cause).kind) {
    case "conflict":
      return "not_replayable";
    case "not_found":
      return "not_found";
    case "forbidden":
      return "forbidden";
    default:
      return "failed";
  }
}

const FAILURE_PHRASE: Record<Exclude<BulkReplayResultKind, "replayed">, string> = {
  not_replayable: "not replayable",
  not_found: "not found",
  forbidden: "not allowed for this session",
  failed: "failed",
};

/** "Replayed 3 of 4 — 1 was not replayable", built from the settled outcomes. */
function summarize(outcomes: readonly BulkReplayOutcome[]): ToastOptions {
  const total = outcomes.length;
  const replayed = outcomes.filter((outcome) => outcome.result === "replayed").length;

  if (replayed === total) {
    return {
      tone: "success",
      title: `Replayed ${total} of ${total}`,
      description: "Each clone is a brand-new pending delivery to its original endpoint.",
    };
  }

  const phrases: string[] = [];
  for (const [result, phrase] of Object.entries(FAILURE_PHRASE)) {
    const count = outcomes.filter((outcome) => outcome.result === result).length;
    if (count > 0) phrases.push(`${count} ${count === 1 ? "was" : "were"} ${phrase}`);
  }

  return {
    // Zero successes is an error; a mixed batch is information — some webhooks
    // *are* on their way, and an error tone would say otherwise.
    tone: replayed === 0 ? "error" : "info",
    title: `Replayed ${replayed} of ${total}`,
    description: `${phrases.join(", ")}.`,
  };
}

export function useBulkReplay(): UseBulkReplayResult {
  const client = useQueryClient();
  const toast = useToast();

  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<BulkReplayProgress | null>(null);
  const [outcomes, setOutcomes] = useState<readonly BulkReplayOutcome[]>(NONE);

  // A ref for the same single-tick reason as the single-replay hook: two calls
  // in one turn would both read the render snapshot of `isRunning` as false,
  // and a doubled batch is a doubled set of webhooks.
  const runningRef = useRef(false);

  const run = useCallback(
    (ids: readonly string[]) => {
      if (runningRef.current || ids.length === 0) return;
      runningRef.current = true;

      const version = getWorkspaceVersion();
      const current = () => version === getWorkspaceVersion();
      const queue = [...ids];
      setIsRunning(true);
      setOutcomes(NONE);
      setProgress({ done: 0, total: queue.length });

      // Collected locally as well as committed to state: the summary toast needs
      // the finished list synchronously, and reading it back out of React state
      // from inside this closure would read the snapshot from before the run.
      const settled: BulkReplayOutcome[] = [];
      let cursor = 0;

      async function worker(): Promise<void> {
        for (;;) {
          if (!current()) return;
          const id = queue[cursor];
          cursor += 1;
          if (id === undefined) return;

          let result: BulkReplayResultKind;
          try {
            await replayDelivery(id);
            result = "replayed";
          } catch (cause) {
            result = resultOf(cause);
          }

          if (!current()) return;
          const outcome: BulkReplayOutcome = { deliveryId: id, result };
          settled.push(outcome);
          // One functional commit per settled item — workers overlap, and a
          // spread of stale state here would drop a sibling's outcome.
          setOutcomes((current) => [...current, outcome]);
          setProgress((current) =>
            current === null ? current : { ...current, done: current.done + 1 },
          );
        }
      }

      const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, () => worker());

      void Promise.all(workers).then(() => {
        runningRef.current = false;
        setIsRunning(false);
        if (!current()) return;

        void client.invalidateQueries({ queryKey: deliveryKeys.all });
        void client.invalidateQueries({ queryKey: analyticsKeys.overview() });

        toast(summarize(settled));
      });
    },
    [client, toast],
  );

  const reset = useCallback(() => {
    // A run in flight owns this state; clearing it mid-batch would make the
    // progress line jump backwards under the user's eyes.
    if (runningRef.current) return;
    setOutcomes(NONE);
    setProgress(null);
  }, []);

  return { run, isRunning, progress, outcomes, reset };
}
