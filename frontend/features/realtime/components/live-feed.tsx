"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { EASE_OUT } from "@/components/ui/motion";
import { STATE_LABEL } from "@/components/ui/status-pill";
import { TimeAgo } from "@/components/ui/time-ago";
import { useFlip } from "@/components/ui/use-flip";
import type { DeliveryState, LiveDeliveryEvent } from "@/lib/domain/types";
import { cn } from "@/lib/utils/cn";
import { formatLatency, shortId } from "@/lib/utils/format";

/**
 * The stream as a timeline: one node on a rail per outcome, newest on top.
 *
 * Pure on purpose — the rows arrive already coalesced and bounded (100 at
 * most, `useWireBoard`'s ring), which is what makes the DOM constant and
 * virtualization unnecessary. The pause control renders here but its state
 * lives in the screen: "paused" means the screen stops passing new rows down
 * (a snapshot), while the hook behind it keeps counting — this component
 * cannot pause anything, it can only ask to. "Problems only" *is* local: it is
 * a view of the rows this component was given, not a decision about what
 * flows.
 *
 * Motion carries one message — *something arrived* — and only for rows that
 * arrive while you are watching: a newcomer drops onto the rail, its siblings
 * glide down to make room (FLIP, `useFlip`), and its node rings once. Rows
 * already there on mount are history and stay still. Reduced motion keeps the
 * rows and drops the movement.
 *
 * Live-region etiquette (faza4.md, a11y notes): the list itself is *not*
 * `aria-live`. A busy workspace would turn per-row announcements into a
 * firehose no screen-reader user can silence except by leaving. Instead a
 * visually hidden summary line re-renders on a slow interval with a rolled-up
 * sentence — and only when the sentence *changes* does the live region speak,
 * so a quiet minute announces nothing at all.
 */

/** How often the hidden summary may re-say the state of the last minute. */
const ANNOUNCE_EVERY_MS = 20_000;
const ANNOUNCE_WINDOW_MS = 60_000;

const STATE_DOT: Record<DeliveryState, string> = {
  success: "bg-success",
  pending: "bg-pending",
  retrying: "bg-retrying",
  failed: "bg-failed",
  dead_letter: "bg-failed",
};

const STATE_TEXT: Record<DeliveryState, string> = {
  success: "text-success-text",
  pending: "text-pending-text",
  retrying: "text-retrying-text",
  failed: "text-failed-text",
  dead_letter: "text-failed-text",
};

function plural(count: number): string {
  return count === 1 ? "delivery" : "deliveries";
}

function isProblem(event: LiveDeliveryEvent): boolean {
  return event.state === "failed" || event.state === "dead_letter";
}

/** The rolled-up sentence. Failures headline it; an all-quiet minute says nothing. */
function summarize(rows: readonly LiveDeliveryEvent[], now: number): string {
  const recent = rows.filter((row) => now - row.receivedAt.getTime() <= ANNOUNCE_WINDOW_MS);
  if (recent.length === 0) return "";

  const failed = recent.filter(isProblem).length;
  if (failed > 0) return `${failed} ${plural(failed)} failed in the last minute.`;

  return `${recent.length} ${plural(recent.length)} in the last minute, all delivered.`;
}

/**
 * A delivery can legitimately appear twice (failed, then its terminal
 * outcome), so the arrival instant joins the key.
 */
function rowKey(event: LiveDeliveryEvent): string {
  return `${event.deliveryId}:${event.receivedAt.getTime()}`;
}

export interface LiveFeedProps {
  /** Newest first, bounded upstream — this component never trims. */
  rows: readonly LiveDeliveryEvent[];
  /** Endpoint id → display label ("host/path"); misses fall back to the short id. */
  endpointLabels: ReadonlyMap<string, string>;
  paused: boolean;
  onTogglePause(): void;
}

export function LiveFeed({ rows, endpointLabels, paused, onTogglePause }: LiveFeedProps) {
  const [announcement, setAnnouncement] = useState("");
  const [problemsOnly, setProblemsOnly] = useState(false);

  // Latest-rows ref so the interval below reads fresh data without being torn
  // down per batch — re-arming a timer on every rAF flush would throttle
  // nothing.
  const rowsRef = useRef(rows);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  useEffect(() => {
    const timer = setInterval(() => {
      // Setting the same string is a no-op render-wise, so an unchanged minute
      // stays silent — the live region only speaks when the DOM changes.
      setAnnouncement(summarize(rowsRef.current, Date.now()));
    }, ANNOUNCE_EVERY_MS);
    return () => clearInterval(timer);
  }, []);

  const visible = useMemo(
    () => (problemsOnly ? rows.filter(isProblem) : rows),
    [rows, problemsOnly],
  );

  return (
    <section aria-labelledby="live-feed-heading">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2
          id="live-feed-heading"
          className="font-display text-text text-[20px] font-semibold tracking-[-0.01em]"
        >
          Live feed
        </h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-pressed={problemsOnly}
            onClick={() => setProblemsOnly((current) => !current)}
            className={cn(
              "hf-press h-8 rounded-full px-3.5 text-[12.5px] font-medium",
              problemsOnly
                ? "text-failed-text bg-[color-mix(in_srgb,var(--status-failed)_16%,transparent)]"
                : "bg-raised text-muted hover:text-text",
            )}
          >
            Problems only
          </button>
          <button
            type="button"
            aria-pressed={paused}
            // The visible word is the start of the accessible name, so speech
            // input ("click Pause") still lands on it.
            aria-label={paused ? "Resume live updates" : "Pause live updates"}
            onClick={onTogglePause}
            className="hf-press bg-raised text-text h-8 rounded-full px-3.5 text-[12.5px] font-medium"
          >
            {paused ? "Resume" : "Pause"}
          </button>
        </div>
      </div>

      {/* Throttled summary for assistive tech — see the file docblock. */}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {rows.length === 0 ? (
        <EmptyFeed>
          Waiting for deliveries — outcomes appear here the moment the stream reports them.
        </EmptyFeed>
      ) : visible.length === 0 ? (
        <EmptyFeed>
          No failures among the latest {rows.length} outcomes. Failed attempts and dead-letters show
          up here as they happen.
        </EmptyFeed>
      ) : (
        <FeedList rows={visible} endpointLabels={endpointLabels} />
      )}
    </section>
  );
}

function EmptyFeed({ children }: { children: React.ReactNode }) {
  return (
    <p className="border-hairline text-faint rounded-2xl border border-dashed px-6 py-10 text-center text-[13px] leading-relaxed">
      {children}
    </p>
  );
}

const ENTER: Keyframe[] = [
  { opacity: 0, transform: "translateY(-14px) scale(0.98)" },
  { opacity: 1, transform: "translateY(0) scale(1)" },
];

function FeedList({
  rows,
  endpointLabels,
}: {
  rows: readonly LiveDeliveryEvent[];
  endpointLabels: ReadonlyMap<string, string>;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  // Anything that arrived before the list mounted is history, not news.
  const [mountedAt] = useState(() => Date.now());
  const layoutKey = useMemo(() => rows.map(rowKey).join(","), [rows]);

  useFlip(listRef, layoutKey, {
    duration: 320,
    easing: EASE_OUT,
    enter: ENTER,
    enterDuration: 380,
  });

  return (
    <ol
      ref={listRef}
      // The list scrolls once it fills; a scrollable region must be
      // keyboard-reachable, and the label is what the tab stop announces.
      tabIndex={0}
      aria-label="Live delivery feed, newest first"
      // The rail is the list's own background — a child element would not be
      // a valid `<ol>` child — so it stays put while the rows scroll.
      className="flex max-h-[560px] flex-col gap-1 overflow-y-auto rounded-2xl bg-[linear-gradient(var(--hairline),var(--hairline))] bg-[length:1px_100%] bg-[position:15px_0] bg-no-repeat pr-1"
    >
      {rows.map((event) => {
        const key = rowKey(event);
        return (
          <FeedRow
            key={key}
            flipId={key}
            event={event}
            label={endpointLabels.get(event.endpointId)}
            arrivedLive={event.receivedAt.getTime() > mountedAt}
          />
        );
      })}
    </ol>
  );
}

function FeedRow({
  flipId,
  event,
  label,
  arrivedLive,
}: {
  flipId: string;
  event: LiveDeliveryEvent;
  label: string | undefined;
  arrivedLive: boolean;
}) {
  const slash = label?.indexOf("/") ?? -1;
  const host = label === undefined ? undefined : slash === -1 ? label : label.slice(0, slash);
  const path = label === undefined || slash === -1 ? "" : label.slice(slash);

  return (
    <li data-flip-id={flipId} className="flex gap-3">
      <div className="flex w-[31px] shrink-0 justify-center pt-[17px]">
        <span
          aria-hidden="true"
          className={cn(
            "ring-ink relative block size-[9px] rounded-full ring-4",
            STATE_DOT[event.state],
            arrivedLive && "hf-ring",
          )}
        />
      </div>

      <div className="hover:bg-raised min-w-0 flex-1 rounded-xl px-3.5 py-2.5 transition-colors duration-150">
        <div className="flex items-baseline justify-between gap-3">
          {host === undefined ? (
            <span className="text-faint min-w-0 truncate font-mono text-[12.5px]">
              {shortId(event.endpointId)}
            </span>
          ) : (
            <span className="text-text min-w-0 truncate text-[13.5px]" title={label}>
              <span className="font-medium">{host}</span>
              <span className="text-muted">{path}</span>
            </span>
          )}
          <TimeAgo
            past
            value={event.receivedAt}
            className="text-faint shrink-0 font-mono text-[11px] tabular-nums"
          />
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11.5px]">
          <span className={cn("font-semibold", STATE_TEXT[event.state])}>
            {STATE_LABEL[event.state]}
          </span>
          <Dot />
          <span className="text-muted tabular-nums">{formatLatency(event.latencyMs)}</span>
          {event.error !== null ? (
            <>
              <Dot />
              <span className="text-failed-text font-mono">{event.error}</span>
            </>
          ) : null}
          <Dot />
          <Link
            href={`/deliveries/${event.deliveryId}`}
            className="text-muted hover:text-accent-text transition-colors duration-100"
            title="Open this delivery"
          >
            #{shortId(event.deliveryId)}
          </Link>
        </div>
      </div>
    </li>
  );
}

function Dot() {
  return (
    <span aria-hidden="true" className="text-faint">
      ·
    </span>
  );
}
