"use client";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { RoleBadge } from "@/components/ui/role-badge";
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
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import type { Invitation } from "@/lib/domain/types";

/**
 * The pending-invitations table. Presentational: view-models in, markup out,
 * every action in a callback the screen wires.
 *
 * `now` is a prop, not a `Date.now()` inside — a component that read the
 * clock during render would be impure (the value would change between two
 * renders with nothing to explain it), and "expired" is the one derived fact
 * this table owns. The backend keeps no status column: expired rows stay
 * listed until revoked, so the pill is computed here from `expiresAt` against
 * the instant the caller pinned, and every row on one render is judged
 * against the same moment.
 *
 * The pill borrows the delivery vocabulary on purpose — `pending` for a live
 * invitation, `failed` renamed "Expired" for a dead one — the same two
 * colours the console already taught, with the word carrying the difference.
 */

export interface InvitationsTableProps {
  invitations: readonly Invitation[];
  canManage: boolean;
  /** The clock every row is judged against, pinned once by the caller. */
  now: number;
  onRevoke(invitation: Invitation): void;
}

export function InvitationsTable({ invitations, canManage, now, onRevoke }: InvitationsTableProps) {
  return (
    <Table caption="Pending invitations" density="comfortable">
      <TableHead>
        <TableRow>
          <TableHeaderCell>Email</TableHeaderCell>
          <TableHeaderCell>Role</TableHeaderCell>
          <TableHeaderCell>Status</TableHeaderCell>
          <TableHeaderCell>Expires</TableHeaderCell>
          <TableHeaderCell>
            {/* Named for assistive tech; the column shows only buttons. */}
            <span className="sr-only">Actions</span>
          </TableHeaderCell>
        </TableRow>
      </TableHead>

      <TableBody
        columnCount={5}
        empty={
          <EmptyState
            title="No pending invitations"
            description="Invite someone and the invitation waits here until it is accepted, revoked, or expires 72 hours after sending."
          />
        }
      >
        {invitations.map((invitation) => {
          const expired = invitation.expiresAt.getTime() <= now;

          return (
            <TableRow key={invitation.id}>
              <TableCell className="max-w-[20rem]">
                <span className="text-text block truncate text-[13px]" title={invitation.email}>
                  {invitation.email}
                </span>
              </TableCell>

              <TableCell>
                <RoleBadge role={invitation.role} />
              </TableCell>

              <TableCell>
                {expired ? (
                  // The same red as a dead delivery, renamed: both are "this
                  // will not arrive", and the word carries the rest.
                  <StatusPill state="failed" size="sm">
                    Expired
                  </StatusPill>
                ) : (
                  <StatusPill state="pending" size="sm" />
                )}
              </TableCell>

              <TableCell className="text-muted text-[13px] whitespace-nowrap">
                <TimeAgo value={invitation.expiresAt} />
              </TableCell>

              <TableCell className="text-right">
                {canManage ? (
                  <Button variant="ghost" size="sm" onClick={() => onRevoke(invitation)}>
                    Revoke
                    <VisuallyHidden>{` the invitation for ${invitation.email}`}</VisuallyHidden>
                  </Button>
                ) : null}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
