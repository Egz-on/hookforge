"use client";

import Link from "next/link";

import { EmptyState } from "@/components/ui/empty-state";
import { StatusPill } from "@/components/ui/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui/table";
import { TimeAgo } from "@/components/ui/time-ago";
import type { Endpoint } from "@/lib/domain/types";
import { cn } from "@/lib/utils/cn";

/**
 * The endpoints table.
 *
 * Presentational: view-models in, markup out. It does not fetch, it does not
 * know what a mutation is, and the row's own actions arrive as an element from
 * the screen above — which is what lets this be storied and axe-swept without a
 * query client.
 */

/**
 * The backend disables an endpoint at five consecutive failures
 * (`Endpoint.max_failure_count`), and `EndpointResponse` does **not** carry that
 * limit — only the count. So the threshold is mirrored here, with the usual
 * consequence of mirroring: if the backend ever makes it configurable, this
 * number is where the two would drift. It is used only to *warn*; nothing in
 * this app decides an endpoint's fate from it.
 */
export const FAILURE_THRESHOLD = 5;

/** Two-thirds of the way there. Early enough to act on, late enough not to nag. */
const WARN_AT = Math.ceil((FAILURE_THRESHOLD * 2) / 3);

export interface EndpointListProps {
  endpoints: readonly Endpoint[];
  /** Per-row controls (edit, delete), rendered in the trailing cell. */
  actions?(endpoint: Endpoint): React.ReactNode;
  /** Shown in place of the rows when there are none. */
  empty?: React.ReactNode;
}

export function EndpointList({ endpoints, actions, empty }: EndpointListProps) {
  return (
    <Table caption="Registered endpoints" density="comfortable" className="max-h-[70vh]">
      <TableHead>
        <TableRow>
          <TableHeaderCell>Endpoint</TableHeaderCell>
          <TableHeaderCell>Subscriptions</TableHeaderCell>
          <TableHeaderCell>Status</TableHeaderCell>
          <TableHeaderCell numeric>Failures</TableHeaderCell>
          <TableHeaderCell>Created</TableHeaderCell>
          {actions ? (
            <TableHeaderCell>
              {/* Named for assistive tech; the column shows only buttons. */}
              <span className="sr-only">Actions</span>
            </TableHeaderCell>
          ) : null}
        </TableRow>
      </TableHead>

      <TableBody
        columnCount={actions ? 6 : 5}
        empty={
          empty ?? (
            <EmptyState
              title="No endpoints yet"
              description="An endpoint is a URL Hookforge POSTs to, and the event types it wants. Register one and every matching event starts flowing to it."
            />
          )
        }
      >
        {endpoints.map((endpoint) => (
          <EndpointRow key={endpoint.id} endpoint={endpoint} actions={actions} />
        ))}
      </TableBody>
    </Table>
  );
}

interface EndpointRowProps {
  endpoint: Endpoint;
  actions?(endpoint: Endpoint): React.ReactNode;
}

function EndpointRow({ endpoint, actions }: EndpointRowProps) {
  return (
    <TableRow>
      <TableCell className="max-w-[24rem]">
        {/* The whole row is not a link: the trailing cell holds buttons, and a
            link wrapping interactive content is invalid and unnavigable. The URL
            is the affordance, which is also the thing somebody is looking for. */}
        <Link
          href={`/endpoints/${endpoint.id}`}
          className="text-text hover:text-accent-text block truncate font-mono text-[13px] transition-colors duration-100"
          title={endpoint.url}
        >
          {endpoint.url}
        </Link>
      </TableCell>

      <TableCell>
        <SubscriptionSummary eventTypes={endpoint.eventTypes} />
      </TableCell>

      <TableCell>
        {/* `success`/`pending` rather than a bespoke pair, so an endpoint's
            state uses the same two colours the delivery board already taught.
            The label is renamed because "Success" is not what an endpoint is. */}
        <StatusPill state={endpoint.isActive ? "success" : "pending"} size="sm">
          {endpoint.isActive ? "Active" : "Disabled"}
        </StatusPill>
      </TableCell>

      <TableCell numeric>
        <FailureCount count={endpoint.failureCount} />
      </TableCell>

      <TableCell className="text-muted text-[13px] whitespace-nowrap">
        <TimeAgo value={endpoint.createdAt} />
      </TableCell>

      {actions ? <TableCell className="text-right">{actions(endpoint)}</TableCell> : null}
    </TableRow>
  );
}

/**
 * Three subscriptions inline, the rest behind a count.
 *
 * An endpoint may carry a hundred, and a cell that rendered all of them would
 * make one row taller than the rest of the table. The `title` carries the full
 * list so nothing is unreachable without navigating.
 */
function SubscriptionSummary({ eventTypes }: { eventTypes: readonly string[] }) {
  const shown = eventTypes.slice(0, 3);
  const remaining = eventTypes.length - shown.length;

  if (eventTypes.length === 0) {
    return <span className="text-faint text-[13px]">None</span>;
  }

  return (
    <span className="flex flex-wrap items-center gap-1" title={eventTypes.join(", ")}>
      {shown.map((eventType) => (
        <span
          key={eventType}
          className="border-hairline bg-raised text-muted rounded-full border px-2 py-px font-mono text-[11px]"
        >
          {eventType}
        </span>
      ))}
      {remaining > 0 ? (
        <span className="text-faint font-mono text-[11px]">{`+${remaining}`}</span>
      ) : null}
    </span>
  );
}

/**
 * The consecutive-failure counter, which is a warning long before it is a
 * number.
 *
 * Colour alone would be the whole signal for a reader who cannot see it, so the
 * warning carries a spoken sentence as well — and the sentence says what the
 * number *means* ("2 away from being disabled"), which the digit does not.
 */
function FailureCount({ count }: { count: number }) {
  if (count === 0) return <span className="text-faint">0</span>;

  const remaining = Math.max(0, FAILURE_THRESHOLD - count);
  const warning = count >= WARN_AT;

  return (
    <span className={cn("font-mono tabular-nums", warning ? "text-retrying" : "text-muted")}>
      {count}
      {warning ? (
        <span className="sr-only">
          {remaining === 0
            ? " consecutive failures — this endpoint has been disabled."
            : ` consecutive failures — ${remaining} more and this endpoint is disabled.`}
        </span>
      ) : null}
    </span>
  );
}
