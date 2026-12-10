"use client";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { RoleBadge } from "@/components/ui/role-badge";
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
import type { WorkspaceRole } from "@/lib/domain/capability";
import type { Member } from "@/lib/domain/types";
import { shortId } from "@/lib/utils/format";

import { RoleSelect } from "./role-select";

/**
 * The roster table. Presentational: view-models in, markup out — it does not
 * fetch, it does not know what a mutation is, and every action lands in a
 * callback the screen above wires, which is what lets it be rendered and
 * axe-swept without a query client.
 *
 * `MemberResponse` carries no email and no name — only ids — so the Member
 * column shows the short id and the "You" marker plus the role badge carry
 * most of the meaning. That is the contract's privacy posture rendered
 * honestly, not a gap: pretending to a directory the API does not offer would
 * mean inventing one.
 *
 * The single-owner model is a **row** fact, not a capability: even a caller
 * with `members.manage` gets no role picker and no Remove on the owner's row,
 * because the backend answers 409 to any attempt to touch it. `canManage`
 * arrives as a prop — this component never asks a permission question itself.
 */

export interface MembersTableProps {
  members: readonly Member[];
  /** The signed-in user, for the "You" marker. `null` while identity loads. */
  currentUserId: string | null;
  canManage: boolean;
  /** The member whose mutation is in flight — only that row's controls lock. */
  pendingUserId?: string | null;
  onChangeRole(userId: string, role: WorkspaceRole): void;
  onRemove(member: Member): void;
}

export function MembersTable({
  members,
  currentUserId,
  canManage,
  pendingUserId = null,
  onChangeRole,
  onRemove,
}: MembersTableProps) {
  return (
    <Table caption="Workspace members" density="comfortable">
      <TableHead>
        <TableRow>
          <TableHeaderCell>Member</TableHeaderCell>
          <TableHeaderCell>Role</TableHeaderCell>
          <TableHeaderCell>Joined</TableHeaderCell>
          <TableHeaderCell>
            {/* Named for assistive tech; the column shows only buttons. */}
            <span className="sr-only">Actions</span>
          </TableHeaderCell>
        </TableRow>
      </TableHead>

      <TableBody
        columnCount={4}
        empty={
          <EmptyState
            title="No members to show"
            description="Every workspace has at least its owner, so an empty roster usually means the list has not loaded."
          />
        }
      >
        {members.map((member) => (
          <MemberRow
            key={member.userId}
            member={member}
            isSelf={currentUserId !== null && member.userId === currentUserId}
            canManage={canManage}
            pending={pendingUserId === member.userId}
            onChangeRole={onChangeRole}
            onRemove={onRemove}
          />
        ))}
      </TableBody>
    </Table>
  );
}

interface MemberRowProps {
  member: Member;
  isSelf: boolean;
  canManage: boolean;
  pending: boolean;
  onChangeRole(userId: string, role: WorkspaceRole): void;
  onRemove(member: Member): void;
}

function MemberRow({ member, isSelf, canManage, pending, onChangeRole, onRemove }: MemberRowProps) {
  // The 409 guard, honoured up front: the owner's row offers nothing to press.
  const editable = canManage && member.role !== "owner";
  const label = shortId(member.userId);

  return (
    <TableRow>
      <TableCell className="whitespace-nowrap">
        <span className="text-text font-mono text-[13px]" title={member.userId}>
          {label}
        </span>
        {isSelf ? (
          // A neutral marker, styled like the role pill beside it: being
          // yourself is a fact, not a state and not a control.
          <span className="text-text ml-2 inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--hairline)_55%,transparent)] px-2 py-px font-mono text-[10px] font-semibold">
            You
          </span>
        ) : null}
      </TableCell>

      <TableCell>
        <span className="flex items-center gap-2.5">
          {/* The badge renders always — the picker *duplicates* the fact while
              offering to change it, so a reader who never opens a menu still
              sees the rank. */}
          <RoleBadge role={member.role} />
          {editable ? (
            <span className="w-36">
              <RoleSelect
                value={member.role}
                label={`Change role for member ${label}`}
                disabled={pending}
                onChange={(next) => onChangeRole(member.userId, next)}
              />
            </span>
          ) : null}
        </span>
      </TableCell>

      <TableCell className="text-muted text-[13px] whitespace-nowrap">
        <TimeAgo value={member.joinedAt} />
      </TableCell>

      <TableCell className="text-right">
        {editable ? (
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => onRemove(member)}>
            Remove
            <VisuallyHidden>{` member ${label}`}</VisuallyHidden>
          </Button>
        ) : null}
      </TableCell>
    </TableRow>
  );
}
