"use client";

import { EmptyState } from "@/components/ui/empty-state";
import { TimeAgo } from "@/components/ui/time-ago";
import type { DeliveryAttempt } from "@/lib/domain/types";
import { cn } from "@/lib/utils/cn";
import { formatHttpStatus, formatLatency } from "@/lib/utils/format";

/**
 * The append-only attempt log.
 *
 * Oldest first, as the backend writes it: an escalating backoff only reads as
 * escalating in the order it happened, and a newest-first timeline turns "1s,
 * 2s, 4s, 8s" into a de-escalation.
 *
 * The security-relevant part is `response_body`. It is bytes from a *remote*
 * server — an endpoint the workspace owner registered, which this app does not
 * control — so it is rendered as text inside a `<pre>` and never as markup.
 * There is no `dangerouslySetInnerHTML` anywhere near it, and the render length
 * is capped again on top of the backend's own truncation.
 */

/**
 * Defence in depth over the server's truncation. A body that arrived longer than
 * this is either a contract change or a backend that stopped truncating, and
 * neither should be able to put half a megabyte of a stranger's HTML into the
 * DOM of an authenticated console.
 */
const MAX_RENDERED_BODY = 4096;

export interface AttemptTimelineProps {
  attempts: readonly DeliveryAttempt[];
  /** Rendered when the log is empty — a queued delivery has no attempts yet. */
  empty?: React.ReactNode;
}

export function AttemptTimeline({ attempts, empty }: AttemptTimelineProps) {
  if (attempts.length === 0) {
    return (
      <>
        {empty ?? (
          <EmptyState
            title="No attempts yet"
            description="This delivery is queued. The first attempt appears here the moment a worker picks it up."
          />
        )}
      </>
    );
  }

  return (
    <ol className="flex flex-col">
      {attempts.map((attempt, index) => (
        <AttemptRow key={attempt.id} attempt={attempt} last={index === attempts.length - 1} />
      ))}
    </ol>
  );
}

export interface AttemptRowProps {
  attempt: DeliveryAttempt;
  last?: boolean;
}

export function AttemptRow({ attempt, last = false }: AttemptRowProps) {
  const body = attempt.responseBody;
  const truncated = body !== null && body.length > MAX_RENDERED_BODY;

  return (
    <li className="relative flex gap-4 pb-5 last:pb-0">
      {/* The rail. Decorative — the ordered list already carries the sequence —
          so it is hidden rather than described. It stops at the last row so the
          timeline does not appear to continue past its own end. */}
      {last ? null : (
        <span aria-hidden="true" className="bg-hairline absolute top-8 bottom-0 left-[13px] w-px" />
      )}

      <span
        aria-hidden="true"
        className={cn(
          "border-hairline bg-panel text-muted relative z-[1] grid size-[27px] shrink-0 place-items-center",
          "rounded-full border font-mono text-[11px] tabular-nums",
        )}
      >
        {attempt.attemptNumber}
      </span>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-text font-mono text-[13px] tabular-nums">
            <span className="sr-only">Attempt {attempt.attemptNumber}, </span>
            {formatHttpStatus(attempt.httpStatusCode)}
          </span>

          {/* The attempt's own outcome word, verbatim from the contract
              (`success`, `failed`, `timeout`). Not a `StatusPill`: an attempt is
              not a delivery, and borrowing the delivery palette would imply a
              retry schedule an attempt does not have. */}
          <span className="text-muted font-mono text-[12px]">{attempt.status}</span>

          <span className="text-muted font-mono text-[12px] tabular-nums">
            {formatLatency(attempt.latencyMs)}
          </span>

          <TimeAgo value={attempt.attemptedAt} className="text-faint ml-auto text-[12px]" />
        </div>

        {body === null ? (
          <p className="text-faint text-[12px]">
            {/* A timeout has no response at all, which is different from a
                response that was empty — saying so is the difference between
                "the server said nothing" and "the server never answered". */}
            No response body — the attempt never got one.
          </p>
        ) : (
          <details className="group">
            <summary className="text-muted hover:text-text w-fit cursor-pointer text-[12px] transition-colors duration-100">
              Response body
              {truncated ? ` (first ${MAX_RENDERED_BODY} characters)` : null}
            </summary>

            {/* `<pre>` with a plain string child: React escapes it, so a body
                containing `<img onerror=…>` renders as those literal
                characters. This is the one place in the console that displays
                bytes from a third-party server. */}
            <pre className="border-hairline bg-ink text-muted mt-2 max-h-64 overflow-auto rounded-[8px] border p-3 font-mono text-[12px] leading-relaxed break-all whitespace-pre-wrap">
              {truncated ? body.slice(0, MAX_RENDERED_BODY) : body}
            </pre>
          </details>
        )}
      </div>
    </li>
  );
}
