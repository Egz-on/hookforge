"use client";

import Link from "next/link";
import { useMemo, useRef } from "react";

import { EmptyState } from "@/components/ui/empty-state";
import { EASE_OUT } from "@/components/ui/motion";
import { STATE_LABEL } from "@/components/ui/status-pill";
import { TimeAgo } from "@/components/ui/time-ago";
import { useFlip } from "@/components/ui/use-flip";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import type { Delivery, DeliveryState, Endpoint } from "@/lib/domain/types";
import { cn } from "@/lib/utils/cn";
import { formatHttpStatus, formatLatency, shortId } from "@/lib/utils/format";

/**
 * The deliveries board.
 *
 * What it deliberately does *not* show is the event type, and the reason is the
 * contract: `DeliveryResponse` carries `webhook_message_id` and `endpoint_id`
 * and neither an event name nor a payload, and there is no message read endpoint
 * to ask. Inventing a name would be a lie; an N+1 lookup would be a lie about
 * performance. So a row is the endpoint plus the engine's own counters, and the
 * event name waits for the contract to offer one.
 *
 * The endpoint label is resolved from the endpoints the console has already
 * loaded — one request for the whole page rather than one per row.
 *
 * Selection and row actions are opt-in props rather than baked in, so the list
 * stays presentational. When `selectable`, the checkbox appears **only on
 * dead-letter rows** — the sole durable state the replay contract accepts —
 * because a checkbox that can be ticked but never acted on teaches the user
 * that selection is decorative.
 *
 * **Look and motion** (the dashboard's "Stream" language, kept a table): rows
 * float on the page with no rules between them and answer the pointer as a
 * whole; state is a coloured dot and word rather than a pill, and the endpoint
 * reads host-first. Motion is reserved for the list actually changing under
 * you — rows that arrive (a refresh, a replay's clone) drop in while the rest
 * glide down (`useFlip`), and a row whose state changed washes once in its new
 * colour. Rows already there on mount stay still, and the screen re-keys the
 * list on a filter change so a new view appears at once rather than animating
 * out of the old one.
 */

export interface DeliveryListProps {
  deliveries: readonly Delivery[];
  /** `id → endpoint`, from `useEndpointsMap`. A miss renders the id. */
  endpoints: ReadonlyMap<string, Endpoint>;
  empty?: React.ReactNode;
  /** Prepends the checkbox column. The selection itself lives in the screen. */
  selectable?: boolean;
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?(id: string): void;
  /** Per-row controls (replay), rendered in a trailing cell like the endpoint list's. */
  rowAction?(delivery: Delivery): React.ReactNode;
}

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

/** The signal colour a changed row washes with. */
const STATE_WASH: Record<DeliveryState, string> = {
  success: "var(--status-success)",
  pending: "var(--status-pending)",
  retrying: "var(--status-retrying)",
  failed: "var(--status-failed)",
  dead_letter: "var(--status-failed)",
};

const ENTER: Keyframe[] = [
  { opacity: 0, transform: "translateY(-6px)" },
  { opacity: 1, transform: "translateY(0)" },
];

/**
 * The wash runs on the cells, not the row: the cells carry the rounded
 * corners, and a row's own background would paint square ones behind them.
 * `--wash` is read back computed, which resolves the token to a colour WAAPI
 * can interpolate.
 */
function washRow(row: HTMLElement): void {
  const colour = getComputedStyle(row).getPropertyValue("--wash").trim();
  if (colour === "") return;
  row.querySelectorAll("td").forEach((cell) => {
    cell.animate(
      [
        { backgroundColor: `color-mix(in srgb, ${colour} 18%, transparent)` },
        { backgroundColor: "transparent" },
      ],
      { duration: 1400, easing: EASE_OUT },
    );
  });
}

const HEADER_CELL =
  "text-faint px-3 pb-1.5 font-mono text-[10.5px] font-medium tracking-[0.12em] uppercase";

export function DeliveryList({
  deliveries,
  endpoints,
  empty,
  selectable = false,
  selectedIds,
  onToggleSelect,
  rowAction,
}: DeliveryListProps) {
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const layoutKey = useMemo(
    () => deliveries.map((delivery) => `${delivery.id}:${delivery.state}`).join(","),
    [deliveries],
  );

  useFlip(bodyRef, layoutKey, {
    duration: 280,
    easing: EASE_OUT,
    enter: ENTER,
    onStateChange: washRow,
  });

  const columnCount = 7 + (selectable ? 1 : 0) + (rowAction ? 1 : 0);

  return (
    // The scroll wrapper is for narrow screens: seven columns of mono do not
    // fold, and a sideways scroll inside the board beats the page scrolling.
    // `relative` is load-bearing: the visually hidden header labels are
    // absolutely positioned, and without a positioned wrapper they escape its
    // clipping and widen the whole page on a phone.
    <div className="relative -mx-1 overflow-x-auto px-1">
      <table className="w-full min-w-[880px] border-separate border-spacing-y-1 text-left text-[13px]">
        <VisuallyHidden as="caption">Deliveries</VisuallyHidden>
        <thead>
          <tr>
            {selectable ? (
              <th scope="col" className={cn(HEADER_CELL, "w-11")}>
                {/* Named for assistive tech; the column shows only checkboxes. */}
                <span className="sr-only">Select</span>
              </th>
            ) : null}
            <th scope="col" className={HEADER_CELL}>
              Delivery
            </th>
            <th scope="col" className={HEADER_CELL}>
              Endpoint
            </th>
            <th scope="col" className={HEADER_CELL}>
              State
            </th>
            <th scope="col" className={cn(HEADER_CELL, "text-right")}>
              Attempts
            </th>
            <th scope="col" className={cn(HEADER_CELL, "text-right")}>
              Status
            </th>
            <th scope="col" className={cn(HEADER_CELL, "text-right")}>
              Latency
            </th>
            <th scope="col" className={HEADER_CELL}>
              Next / completed
            </th>
            {rowAction ? (
              <th scope="col" className={HEADER_CELL}>
                <span className="sr-only">Actions</span>
              </th>
            ) : null}
          </tr>
        </thead>

        <tbody ref={bodyRef}>
          {deliveries.length === 0 ? (
            <tr>
              <td colSpan={columnCount} className="py-6">
                {empty ?? (
                  <EmptyState
                    title="No deliveries here"
                    description="Nothing has been dispatched that matches this view. Send a test event from the endpoints screen, or widen the filters."
                  />
                )}
              </td>
            </tr>
          ) : (
            deliveries.map((delivery) => (
              <DeliveryRow
                key={delivery.id}
                delivery={delivery}
                endpoint={endpoints.get(delivery.endpointId) ?? null}
                selectable={selectable}
                selected={selectedIds?.has(delivery.id) ?? false}
                onToggleSelect={onToggleSelect}
                rowAction={rowAction}
              />
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

interface DeliveryRowProps {
  delivery: Delivery;
  endpoint: Endpoint | null;
  selectable: boolean;
  selected: boolean;
  onToggleSelect?(id: string): void;
  rowAction?(delivery: Delivery): React.ReactNode;
}

/**
 * Every cell paints the row's background: a `<tr>` cannot round its corners,
 * so the first and last cells do, and the hover and selection tints have to
 * land on all of them to read as one strip.
 */
const CELL =
  "px-3 py-2.5 align-middle transition-colors duration-150 first:rounded-l-xl last:rounded-r-xl";

function DeliveryRow({
  delivery,
  endpoint,
  selectable,
  selected,
  onToggleSelect,
  rowAction,
}: DeliveryRowProps) {
  const cell = cn(
    CELL,
    selected ? "bg-[color-mix(in_srgb,var(--accent)_9%,transparent)]" : "group-hover:bg-raised",
  );
  const host = endpoint === null ? null : splitUrl(endpoint.url);

  return (
    <tr
      data-flip-id={delivery.id}
      data-flip-state={delivery.state}
      className="group"
      style={{ "--wash": STATE_WASH[delivery.state] } as React.CSSProperties}
    >
      {selectable ? (
        <td className={cn(cell, "w-11")}>
          {delivery.state === "dead_letter" ? (
            // The label is the 44px target: `size-11` centred on a 16px box,
            // with negative vertical margin so the row keeps its height.
            <label className="-my-2 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center align-middle">
              <input
                type="checkbox"
                checked={selected}
                onChange={() => onToggleSelect?.(delivery.id)}
                // Named per row: five bare "Select" checkboxes read identically
                // in a screen reader's form-controls list.
                aria-label={`Select delivery ${shortId(delivery.id)}`}
                className="accent-accent size-4 cursor-pointer"
              />
            </label>
          ) : null}
        </td>
      ) : null}

      <td className={cell}>
        <Link
          href={`/deliveries/${delivery.id}`}
          className="text-text hover:text-accent-text font-mono text-[12.5px] transition-colors duration-100 hover:opacity-100"
        >
          {shortId(delivery.id)}
        </Link>
      </td>

      <td className={cn(cell, "max-w-[22rem]")}>
        {endpoint !== null && host !== null ? (
          <span className="block truncate text-[13px]" title={endpoint.url}>
            <span className="text-text font-medium">{host.host}</span>
            <span className="text-muted">{host.path}</span>
          </span>
        ) : (
          // The endpoint may have been deleted since the delivery was made —
          // its history survives, and a missing label is not an error state.
          <span className="text-faint font-mono text-[12px]" title={delivery.endpointId}>
            {shortId(delivery.endpointId)}
          </span>
        )}
      </td>

      <td className={cell}>
        <span className="inline-flex items-center gap-2 whitespace-nowrap">
          <span
            aria-hidden="true"
            className={cn("size-[7px] shrink-0 rounded-full", STATE_DOT[delivery.state])}
          />
          <span className={cn("font-mono text-[11.5px] font-semibold", STATE_TEXT[delivery.state])}>
            {STATE_LABEL[delivery.state]}
          </span>
        </span>
      </td>

      <td className={cn(cell, "text-muted text-right font-mono tabular-nums")}>
        {delivery.attemptCount}
      </td>
      <td
        className={cn(
          cell,
          "text-right font-mono tabular-nums",
          delivery.lastHttpStatus === null
            ? "text-faint"
            : delivery.lastHttpStatus >= 400
              ? "text-failed-text"
              : "text-text",
        )}
      >
        {formatHttpStatus(delivery.lastHttpStatus)}
      </td>
      <td className={cn(cell, "text-muted text-right font-mono tabular-nums")}>
        {formatLatency(delivery.lastLatencyMs)}
      </td>

      <td className={cn(cell, "text-muted font-mono text-[11.5px] whitespace-nowrap")}>
        <DeliveryTiming delivery={delivery} />
      </td>

      {rowAction ? <td className={cn(cell, "text-right")}>{rowAction(delivery)}</td> : null}
    </tr>
  );
}

function splitUrl(url: string): { host: string; path: string } {
  try {
    const parsed = new URL(url);
    return { host: parsed.host, path: parsed.pathname === "/" ? "" : parsed.pathname };
  } catch {
    return { host: url, path: "" };
  }
}

/**
 * One column for two mutually exclusive facts.
 *
 * A delivery is either finished (`completed_at`) or waiting (`next_retry_at`),
 * never both, so two columns would leave one of them empty on every row. The
 * prefix is what tells them apart, and it is text rather than an icon because
 * the difference between "delivered 3 minutes ago" and "retries in 3 minutes"
 * is the whole meaning of the cell.
 */
function DeliveryTiming({ delivery }: { delivery: Delivery }) {
  if (delivery.completedAt !== null) {
    return (
      <>
        <span className="text-faint">done </span>
        <TimeAgo past value={delivery.completedAt} />
      </>
    );
  }

  if (delivery.nextRetryAt !== null) {
    return (
      <>
        <span className="text-faint">retry </span>
        <TimeAgo value={delivery.nextRetryAt} className="text-retrying-text" />
      </>
    );
  }

  return <span className="text-faint">—</span>;
}
