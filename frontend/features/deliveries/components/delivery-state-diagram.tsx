import { STATE_LABEL } from "@/components/ui/status-pill";
import type { DeliveryState } from "@/lib/domain/types";
import { cn } from "@/lib/utils/cn";

/**
 * The delivery state machine, with the current node lit.
 *
 * A diagram rather than a pill, because a pill answers "what is it now" and this
 * answers "what can happen next" — which is the question somebody staring at a
 * dead-lettered delivery is actually asking. It is the backend's machine, drawn
 * once: `pending → success | failed`, `failed → pending (a scheduled retry) |
 * dead_letter`, with `retrying` as the derived name for a `pending` that has
 * been round the loop.
 *
 * Static markup, not an SVG library and not a canvas: it is five boxes and four
 * arrows, and it renders on the server with no JavaScript at all.
 *
 * The current state is not carried by colour alone — the lit node is also the
 * one marked `aria-current`, and it is named in the caption above the diagram.
 */

export interface DeliveryStateDiagramProps {
  state: DeliveryState;
  className?: string;
}

/**
 * Left to right in the order a delivery travels, with the two terminals last.
 * `failed` sits between `retrying` and `dead_letter` because that is where the
 * engine puts it — a failed attempt is either re-queued or exhausted.
 */
const FLOW: ReadonlyArray<{ state: DeliveryState; note: string }> = [
  { state: "pending", note: "queued, not yet attempted" },
  { state: "retrying", note: "attempted, waiting out a backoff" },
  { state: "failed", note: "an attempt just failed" },
  { state: "success", note: "2xx — delivered" },
  { state: "dead_letter", note: "retries exhausted" },
];

const NODE_TONE: Record<DeliveryState, string> = {
  pending: "border-pending text-pending-text",
  retrying: "border-retrying text-retrying-text",
  success: "border-success text-success-text",
  failed: "border-failed text-failed-text",
  dead_letter: "border-failed text-failed-text",
};

export function DeliveryStateDiagram({ state, className }: DeliveryStateDiagramProps) {
  return (
    <figure className={cn("flex flex-col gap-2", className)}>
      <figcaption className="text-muted text-[12px]">
        {`This delivery is `}
        <span className="text-text font-semibold">{STATE_LABEL[state]}</span>
        {`. The engine moves it left to right; only success and dead-letter are terminal.`}
      </figcaption>

      {/* An ordered list, so the sequence is a fact in the accessibility tree
          rather than a visual arrangement a screen reader has to infer. */}
      <ol className="flex flex-wrap items-center gap-1.5">
        {FLOW.map((node, index) => {
          const current = node.state === state;

          return (
            <li key={node.state} className="flex items-center gap-1.5">
              {index > 0 ? (
                <span aria-hidden="true" className="text-faint font-mono text-[12px]">
                  →
                </span>
              ) : null}

              <span
                // `aria-current="step"` is what makes the highlight legible
                // without colour: the lit node announces as the current one.
                aria-current={current ? "step" : undefined}
                title={node.note}
                className={cn(
                  "rounded-full border px-2.5 py-1 font-mono text-[11px] whitespace-nowrap",
                  current
                    ? cn(NODE_TONE[node.state], "bg-raised font-semibold")
                    : "border-hairline text-faint",
                )}
              >
                {STATE_LABEL[node.state]}
              </span>
            </li>
          );
        })}
      </ol>
    </figure>
  );
}
