"use client";

import { Button } from "@/components/ui/button";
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
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import type { AlertRule } from "@/lib/domain/types";
import { formatCount } from "@/lib/utils/format";

/**
 * The alert-rules table.
 *
 * Presentational: view-models in, markup out. It does not fetch, it does not
 * know what a mutation is, and every action lands in a callback the screen
 * above wires — which is what lets this be rendered and axe-swept without a
 * query client.
 *
 * The endpoint labels arrive as a prepared map rather than the endpoints
 * themselves: `AlertRule` carries an `endpoint_id` and nothing else about the
 * endpoint, and resolving ids is the screen's cross-slice business, not this
 * table's.
 */

export interface AlertRuleListProps {
  rules: readonly AlertRule[];
  /** `endpointId → URL`, for naming a scoped rule's target. */
  endpointLabels: ReadonlyMap<string, string>;
  onEdit(rule: AlertRule): void;
  onToggleActive(rule: AlertRule): void;
  onDelete(rule: AlertRule): void;
  /** The rule whose pause/activate is in flight — only that row shows the wait. */
  togglePendingId?: string | null;
  /** Shown in place of the rows when there are none. */
  empty?: React.ReactNode;
}

export function AlertRuleList({
  rules,
  endpointLabels,
  onEdit,
  onToggleActive,
  onDelete,
  togglePendingId = null,
  empty,
}: AlertRuleListProps) {
  return (
    <Table caption="Alert rules" density="comfortable" className="max-h-[70vh]">
      <TableHead>
        <TableRow>
          <TableHeaderCell>Scope</TableHeaderCell>
          <TableHeaderCell>Threshold</TableHeaderCell>
          <TableHeaderCell>Sends to</TableHeaderCell>
          <TableHeaderCell>Status</TableHeaderCell>
          <TableHeaderCell>Created</TableHeaderCell>
          <TableHeaderCell>
            {/* Named for assistive tech; the column shows only buttons. */}
            <span className="sr-only">Actions</span>
          </TableHeaderCell>
        </TableRow>
      </TableHead>

      <TableBody
        columnCount={6}
        empty={
          empty ?? (
            <EmptyState
              title="No alert rules yet"
              description="A rule watches delivery failures and emails you when a threshold is crossed inside its window. Scope one to a single endpoint, or watch everything."
            />
          )
        }
      >
        {rules.map((rule) => (
          <AlertRuleRow
            key={rule.id}
            rule={rule}
            endpointLabels={endpointLabels}
            onEdit={onEdit}
            onToggleActive={onToggleActive}
            onDelete={onDelete}
            togglePending={togglePendingId === rule.id}
          />
        ))}
      </TableBody>
    </Table>
  );
}

interface AlertRuleRowProps {
  rule: AlertRule;
  endpointLabels: ReadonlyMap<string, string>;
  onEdit(rule: AlertRule): void;
  onToggleActive(rule: AlertRule): void;
  onDelete(rule: AlertRule): void;
  togglePending: boolean;
}

function AlertRuleRow({
  rule,
  endpointLabels,
  onEdit,
  onToggleActive,
  onDelete,
  togglePending,
}: AlertRuleRowProps) {
  // The raw id when the endpoint has since been deleted — an honest label,
  // where a blank cell would read as "every endpoint".
  const scope =
    rule.endpointId === null ? null : (endpointLabels.get(rule.endpointId) ?? rule.endpointId);

  return (
    <TableRow>
      <TableCell className="max-w-[20rem]">
        {scope === null ? (
          <span className="text-muted text-[13px]">Every endpoint</span>
        ) : (
          <span className="text-text block truncate font-mono text-[13px]" title={scope}>
            {scope}
          </span>
        )}
      </TableCell>

      <TableCell className="whitespace-nowrap">
        {/* One phrase, not two columns: "5 fails / 10 min" is the rule's whole
            arithmetic, and splitting it would make the reader recompose it. */}
        <span className="text-text font-mono text-[13px] tabular-nums">
          {`${formatCount(rule.failureThreshold)} fails / ${formatCount(rule.windowMinutes)} min`}
        </span>
      </TableCell>

      <TableCell className="max-w-[18rem]">
        <span
          className="block truncate text-[13px]"
          title={`${rule.channel} to ${rule.destination}`}
        >
          <span className="text-muted">{`${rule.channel} → `}</span>
          <span className="text-text">{rule.destination}</span>
        </span>
      </TableCell>

      <TableCell>
        {/* `success`/`pending` rather than a bespoke pair, so a rule's state
            uses the same two colours the delivery board already taught. The
            label is renamed because "Success" is not what a rule is. */}
        <StatusPill state={rule.isActive ? "success" : "pending"} size="sm">
          {rule.isActive ? "Active" : "Paused"}
        </StatusPill>
      </TableCell>

      <TableCell className="text-muted text-[13px] whitespace-nowrap">
        <TimeAgo value={rule.createdAt} />
      </TableCell>

      <TableCell className="text-right">
        <span className="inline-flex gap-1.5">
          <Button variant="ghost" size="sm" onClick={() => onEdit(rule)}>
            Edit
            <VisuallyHidden>{` the rule for ${rule.destination}`}</VisuallyHidden>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            loading={togglePending}
            onClick={() => onToggleActive(rule)}
          >
            {rule.isActive ? "Pause" : "Activate"}
            <VisuallyHidden>{` the rule for ${rule.destination}`}</VisuallyHidden>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onDelete(rule)}>
            Delete
            <VisuallyHidden>{` the rule for ${rule.destination}`}</VisuallyHidden>
          </Button>
        </span>
      </TableCell>
    </TableRow>
  );
}
