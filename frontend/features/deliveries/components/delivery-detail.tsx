"use client";

import { StatusPill } from "@/components/ui/status-pill";
import { TimeAgo } from "@/components/ui/time-ago";
import type { Delivery, Endpoint } from "@/lib/domain/types";
import { formatHttpStatus, formatLatency, shortId } from "@/lib/utils/format";

import { DeliveryStateDiagram } from "./delivery-state-diagram";

/**
 * One delivery's header: what state it is in, what the engine has spent on it,
 * and what happens next.
 *
 * The counters are a definition list rather than a grid of divs, because that is
 * what they are — term and value — and it is what makes each number reachable
 * with its own name instead of as a bare digit floating next to a label.
 */

export interface DeliveryDetailProps {
  delivery: Delivery;
  /** `null` when the endpoint has since been deleted — its history survives it. */
  endpoint: Endpoint | null;
}

export function DeliveryDetail({ delivery, endpoint }: DeliveryDetailProps) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <StatusPill state={delivery.state} />
        <span className="text-muted font-mono text-[13px]">{shortId(delivery.id)}</span>
      </div>

      <DeliveryStateDiagram state={delivery.state} />

      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        <Detail term="Endpoint">
          {endpoint ? (
            <span className="font-mono text-[13px] break-all">{endpoint.url}</span>
          ) : (
            <span className="text-faint font-mono text-[13px]">
              {shortId(delivery.endpointId)} — deleted
            </span>
          )}
        </Detail>

        <Detail term="Message">
          <span className="font-mono text-[13px]" title={delivery.messageId}>
            {shortId(delivery.messageId)}
          </span>
        </Detail>

        <Detail term="Attempts">
          <span className="font-mono tabular-nums">{delivery.attemptCount}</span>
        </Detail>

        <Detail term="Last status">
          <span className="font-mono tabular-nums">
            {formatHttpStatus(delivery.lastHttpStatus)}
          </span>
        </Detail>

        <Detail term="Last latency">
          <span className="font-mono tabular-nums">{formatLatency(delivery.lastLatencyMs)}</span>
        </Detail>

        {/* Next retry and completion are mutually exclusive — a delivery is
            either finished or waiting — so only the one that applies is
            rendered rather than showing an em dash under the other. */}
        {delivery.completedAt !== null ? (
          <Detail term="Completed">
            <TimeAgo value={delivery.completedAt} />
          </Detail>
        ) : delivery.nextRetryAt !== null ? (
          <Detail term="Next retry">
            <TimeAgo value={delivery.nextRetryAt} />
          </Detail>
        ) : (
          <Detail term="Next retry">
            <span className="text-faint">not scheduled</span>
          </Detail>
        )}
      </dl>
    </div>
  );
}

function Detail({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    // `<div>` inside `<dl>` is the grouping HTML allows and CSS grid needs —
    // without it the terms and values become independent grid items and drift
    // apart the moment one of them wraps.
    <div className="flex flex-col gap-1">
      <dt className="text-muted text-[11px] font-semibold tracking-wide uppercase">{term}</dt>
      <dd className="text-text min-w-0 text-[14px]">{children}</dd>
    </div>
  );
}
