"use client";

import { Button } from "@/components/ui/button";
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
import type { ApiKeySummary } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/utils/format";

/**
 * The API-key table.
 *
 * Presentational: view-models in, markup out. It does not fetch, it does not
 * know what a mutation is, and the one action it offers lands in a callback
 * the screen above wires — which is what lets this be rendered and axe-swept
 * without a query client.
 *
 * It can never render a secret, and that is structural rather than
 * disciplinary: `ApiKeySummary` carries no key field, so there is no spelling
 * of this component that leaks one. The raw value exists only in the reveal
 * dialog's transient prop, which is a different type on purpose.
 *
 * `canManage` arrives as a prop, never as an internal role check — the screen
 * asks `useCan` and this table renders the answer. When it is false the
 * Actions column is absent entirely rather than present-but-empty: a header
 * for a column no row can fill is a promise to a screen-reader user that the
 * table never keeps.
 */

/** Null renders as an em dash, per `format.ts`: a fact nobody recorded is not a zero. */
const NONE = "—";

export interface ApiKeysTableProps {
  apiKeys: readonly ApiKeySummary[];
  /** Whether the viewer may revoke — decided by the screen, rendered here. */
  canManage: boolean;
  /** The key whose revoke is in flight — only that row shows the wait. */
  pendingId?: string | null;
  onRevoke(key: ApiKeySummary): void;
}

export function ApiKeysTable({
  apiKeys,
  canManage,
  pendingId = null,
  onRevoke,
}: ApiKeysTableProps) {
  return (
    <Table caption="API keys" density="comfortable" className="max-h-[70vh]">
      <TableHead>
        <TableRow>
          <TableHeaderCell>Name</TableHeaderCell>
          <TableHeaderCell>Status</TableHeaderCell>
          <TableHeaderCell>Created</TableHeaderCell>
          <TableHeaderCell>Last used</TableHeaderCell>
          <TableHeaderCell>Expires</TableHeaderCell>
          {canManage ? (
            <TableHeaderCell>
              {/* Named for assistive tech; the column shows only buttons. */}
              <span className="sr-only">Actions</span>
            </TableHeaderCell>
          ) : null}
        </TableRow>
      </TableHead>

      <TableBody columnCount={canManage ? 6 : 5}>
        {apiKeys.map((key) => (
          <ApiKeyRow
            key={key.id}
            apiKey={key}
            canManage={canManage}
            pending={pendingId === key.id}
            onRevoke={onRevoke}
          />
        ))}
      </TableBody>
    </Table>
  );
}

interface ApiKeyRowProps {
  apiKey: ApiKeySummary;
  canManage: boolean;
  pending: boolean;
  onRevoke(key: ApiKeySummary): void;
}

function ApiKeyRow({ apiKey, canManage, pending, onRevoke }: ApiKeyRowProps) {
  return (
    <TableRow>
      <TableCell className="max-w-[18rem]">
        <span className="text-text block truncate text-[13px] font-semibold" title={apiKey.name}>
          {apiKey.name}
        </span>
      </TableCell>

      <TableCell>
        {/* `success`/`failed` rather than a bespoke pair: a revoked key is a
            credential that no longer arrives, which is the meaning the board
            already taught for that red. The word carries the rest. */}
        <StatusPill state={apiKey.isActive ? "success" : "failed"} size="sm">
          {apiKey.isActive ? "Active" : "Revoked"}
        </StatusPill>
      </TableCell>

      <TableCell className="text-muted text-[13px] whitespace-nowrap">
        <TimeAgo value={apiKey.createdAt} />
      </TableCell>

      <TableCell className="text-muted text-[13px] whitespace-nowrap">
        {/* An em dash, not "never": the column answers "when", and a key with
            no recorded use has no when — `formatLatency` spells null the same
            way for the same reason. */}
        {apiKey.lastUsedAt === null ? NONE : <TimeAgo value={apiKey.lastUsedAt} />}
      </TableCell>

      <TableCell className="text-muted text-[13px] whitespace-nowrap">
        {/* Absolute rather than relative: an expiry is a deadline someone put
            in a calendar, and "in 3 months" is not what their calendar says. */}
        {apiKey.expiresAt === null ? NONE : formatDateTime(apiKey.expiresAt)}
      </TableCell>

      {canManage ? (
        <TableCell className="text-right">
          {/* Only a *live* key offers the action: revoking is one-way and the
              server 404s a second attempt, so a revoked row has nothing to do. */}
          {apiKey.isActive ? (
            <Button variant="ghost" size="sm" loading={pending} onClick={() => onRevoke(apiKey)}>
              Revoke
              <VisuallyHidden>{` ${apiKey.name}`}</VisuallyHidden>
            </Button>
          ) : null}
        </TableCell>
      ) : null}
    </TableRow>
  );
}
