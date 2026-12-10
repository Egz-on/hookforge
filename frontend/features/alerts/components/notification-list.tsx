"use client";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Spinner } from "@/components/ui/spinner";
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
import type { AlertNotification } from "@/lib/domain/types";
import { shortId } from "@/lib/utils/format";

/**
 * The send/cooldown ledger — read-only, dense, newest first.
 *
 * Presentational: rows and labels in, markup out. The rule labels arrive as a
 * prepared map because a notification carries only a `ruleId`, and resolving
 * ids against the rules list is the screen's business.
 *
 * The load-more affordance is written inline rather than reusing
 * `features/deliveries/components/load-more.tsx`: the dependency rule forbids
 * one slice's components importing another's, and a shared home under
 * `components/` would promote a two-user pattern into the design system. The
 * duplication is deliberate and recorded — a simple button plus the
 * end-of-list sentence, without the deliveries board's IntersectionObserver
 * (a ledger is consulted, not monitored; auto-fetching pages of it would be
 * paying a network cost for scroll position).
 */

export interface NotificationListProps {
  notifications: readonly AlertNotification[];
  /** `ruleId → destination`, for naming the rule that fired. */
  ruleLabels: ReadonlyMap<string, string>;
  hasNextPage: boolean;
  isFetching: boolean;
  onLoadMore(): void;
}

export function NotificationList({
  notifications,
  ruleLabels,
  hasNextPage,
  isFetching,
  onLoadMore,
}: NotificationListProps) {
  return (
    <div className="flex flex-col gap-1">
      <Table caption="Alert notifications" density="dense" className="max-h-[70vh]">
        <TableHead>
          <TableRow>
            {/* "Sent at", not "Sent" — the status pill one column over already
                wears that word, and two cells saying it would leave a screen
                reader hearing the outcome twice per row. */}
            <TableHeaderCell>Sent at</TableHeaderCell>
            <TableHeaderCell>Rule</TableHeaderCell>
            <TableHeaderCell>Status</TableHeaderCell>
            <TableHeaderCell>Delivery</TableHeaderCell>
          </TableRow>
        </TableHead>

        <TableBody
          columnCount={4}
          empty={
            <EmptyState
              title="No notifications yet"
              description="When a rule's threshold is crossed, the send lands here — one row per alert, kept even after the rule is deleted."
            />
          }
        >
          {notifications.map((notification) => (
            <NotificationRow
              key={notification.id}
              notification={notification}
              ruleLabels={ruleLabels}
            />
          ))}
        </TableBody>
      </Table>

      {/* Windowed alerts aggregate many failures, so `deliveryId` is null on
          every row today — said once under the table rather than implied by a
          column of dashes. */}
      <p className="text-faint px-1 text-[12px]">
        Windowed alerts summarise many deliveries, so most rows point at no single one.
      </p>

      {hasNextPage ? (
        <div className="flex justify-center py-4">
          <Button variant="ghost" size="sm" onClick={onLoadMore} disabled={isFetching}>
            {isFetching ? (
              <>
                <Spinner size="sm" label={null} />
                Loading
              </>
            ) : (
              "Load more"
            )}
          </Button>
        </div>
      ) : notifications.length > 0 ? (
        // `GET /alert-notifications` has no total, so "that is all of them" is
        // otherwise indistinguishable from a page that failed to load.
        <p className="text-faint py-4 text-center text-[12px]">
          That is every notification in the ledger.
        </p>
      ) : null}
    </div>
  );
}

interface NotificationRowProps {
  notification: AlertNotification;
  ruleLabels: ReadonlyMap<string, string>;
}

function NotificationRow({ notification, ruleLabels }: NotificationRowProps) {
  const ruleLabel = ruleLabels.get(notification.ruleId);

  return (
    <TableRow>
      <TableCell className="text-muted text-[13px] whitespace-nowrap">
        <TimeAgo value={notification.sentAt} />
      </TableCell>

      <TableCell className="max-w-[18rem]">
        {ruleLabel === undefined ? (
          // The rule has since been deleted; the ledger row outlives it. The
          // shortened id still tells two dead rules apart by eye.
          <span className="text-faint font-mono text-[13px]">{shortId(notification.ruleId)}</span>
        ) : (
          <span className="text-text block truncate text-[13px]" title={ruleLabel}>
            {ruleLabel}
          </span>
        )}
      </TableCell>

      <TableCell>
        {/* The ledger's own vocabulary on the board's two colours: a send that
            worked is green, one the channel refused is red. An unexpected
            status string is worn verbatim on the failure colour — showing an
            unknown word honestly beats guessing it green. */}
        <StatusPill state={notification.status === "sent" ? "success" : "failed"} size="sm">
          {notification.status === "sent"
            ? "Sent"
            : notification.status === "failed"
              ? "Failed"
              : notification.status}
        </StatusPill>
      </TableCell>

      <TableCell>
        {notification.deliveryId === null ? (
          <span className="text-faint">—</span>
        ) : (
          <Link
            href={`/deliveries/${notification.deliveryId}`}
            className="text-text hover:text-accent-text font-mono text-[13px] transition-colors duration-100"
          >
            {shortId(notification.deliveryId)}
          </Link>
        )}
      </TableCell>
    </TableRow>
  );
}
