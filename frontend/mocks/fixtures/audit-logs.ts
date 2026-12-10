import type { AuditLogItemDto } from "@/lib/api/dto";

import { INVITATION_IDS } from "./invitations";
import { SEEDED_USER } from "./users";

/**
 * The audit ledger — append-only, which makes it the one Phase 6 store with no
 * update and no delete: a mutation elsewhere (a role change, a revoked invite)
 * *appends* here, and that is the entire write surface. The read side is the
 * filtered, paginated list the audit screen renders.
 *
 * Seeded with a short coherent history for the seeded owner workspace so the
 * screen has content in dev and e2e before anyone has performed a mutation:
 * an invite that was accepted, the member's promotion and eventual removal,
 * and the two invitations the seeded invitation store still holds.
 */

/**
 * A user who was invited, promoted and removed before the fixtures begin — the
 * ledger keeps naming people the member list no longer shows, which is exactly
 * the property that makes an audit trail worth rendering.
 */
const DEPARTED_USER_ID = "6c2e8f04-5d17-4a93-b8e0-1f74c6a9d325";

export const auditLogFixtures = [
  {
    id: "e5b09d13-7a48-4c26-9e81-3d5f0b6c7a94",
    workspace_id: SEEDED_USER.workspaceId,
    actor_user_id: SEEDED_USER.userId,
    action: "invitation.created",
    resource_type: "invitation",
    resource_id: INVITATION_IDS.pendingDana,
    metadata: { email: "dana@hookforge.dev", role: "member" },
    ip_address: null,
    created_at: "2026-07-28T09:30:00.000Z",
  },
  {
    id: "f1c74a58-3b92-4d06-8a5e-7c0d29e4b163",
    workspace_id: SEEDED_USER.workspaceId,
    actor_user_id: SEEDED_USER.userId,
    action: "member.removed",
    resource_type: "workspace_member",
    resource_id: DEPARTED_USER_ID,
    metadata: { role: "member" },
    ip_address: null,
    created_at: "2026-07-22T16:45:00.000Z",
  },
  {
    id: "b8e21f36-9c04-4a57-bd28-6e1a3f90c572",
    workspace_id: SEEDED_USER.workspaceId,
    actor_user_id: SEEDED_USER.userId,
    action: "member.role_changed",
    resource_type: "workspace_member",
    resource_id: DEPARTED_USER_ID,
    metadata: { old_role: "viewer", new_role: "member" },
    ip_address: null,
    created_at: "2026-07-15T11:20:00.000Z",
  },
  {
    // The accepting user is the actor — the one action in the ledger whose
    // actor is not an admin, because accept is the one route that is public.
    id: "a94d5c07-1e83-4f62-9b30-8d2c7e51a406",
    workspace_id: SEEDED_USER.workspaceId,
    actor_user_id: DEPARTED_USER_ID,
    action: "invitation.accepted",
    resource_type: "workspace_member",
    resource_id: DEPARTED_USER_ID,
    metadata: { invitation_id: "d07f3a92-6b15-4e84-a2c9-0e58b1d47f36", role: "viewer" },
    ip_address: null,
    created_at: "2026-07-08T10:05:00.000Z",
  },
  {
    id: "c3a86e50-2d79-4b14-8f6a-5e09d3c2b781",
    workspace_id: SEEDED_USER.workspaceId,
    actor_user_id: SEEDED_USER.userId,
    action: "invitation.created",
    resource_type: "invitation",
    resource_id: INVITATION_IDS.expiredMiriam,
    metadata: { email: "miriam@hookforge.dev", role: "viewer" },
    ip_address: null,
    created_at: "2026-06-01T10:00:00.000Z",
  },
] satisfies AuditLogItemDto[];

let auditRows: AuditLogItemDto[] = [...auditLogFixtures];

let minted = 0;

/** Counter-shaped v4 under a fixture-local prefix — same reasoning as `users.ts`. */
function nextAuditId(): string {
  minted += 1;
  return `a0d17000-0000-4000-8000-${minted.toString(16).padStart(12, "0")}`;
}

export interface AuditRowInput {
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string | null;
  readonly metadata: Record<string, unknown>;
}

/**
 * The write path every Phase 6 mutation shares. `ip_address` is always null:
 * the backend records the client address it can see, and this process is not a
 * network hop — inventing one would be the mock claiming knowledge it lacks.
 */
export function appendAuditRow(entry: AuditRowInput): AuditLogItemDto {
  const row: AuditLogItemDto = {
    id: nextAuditId(),
    workspace_id: entry.workspaceId,
    actor_user_id: entry.actorUserId,
    action: entry.action,
    resource_type: entry.resourceType,
    resource_id: entry.resourceId,
    metadata: entry.metadata,
    ip_address: null,
    created_at: new Date().toISOString(),
  };

  auditRows = [row, ...auditRows];
  return row;
}

export interface AuditListFilters {
  readonly action: string | null;
  readonly resourceType: string | null;
  /** Milliseconds since epoch; the handler parses the query strings. */
  readonly since: number | null;
  readonly until: number | null;
  readonly limit: number;
  readonly offset: number;
}

/**
 * The repository's exact read: `since` inclusive, `until` exclusive, ordered
 * `created_at` descending with `id` ascending as the tiebreaker — the tiebreak
 * matters because two rows in one request share a timestamp, and LIMIT/OFFSET
 * pages over a non-total order would duplicate or skip rows.
 */
export function listAuditRows(workspaceId: string, filters: AuditListFilters): AuditLogItemDto[] {
  let rows = auditRows.filter((row) => row.workspace_id === workspaceId);

  if (filters.action !== null) rows = rows.filter((row) => row.action === filters.action);
  if (filters.resourceType !== null) {
    rows = rows.filter((row) => row.resource_type === filters.resourceType);
  }
  if (filters.since !== null) {
    const since = filters.since;
    rows = rows.filter((row) => Date.parse(row.created_at) >= since);
  }
  if (filters.until !== null) {
    const until = filters.until;
    rows = rows.filter((row) => Date.parse(row.created_at) < until);
  }

  rows = [...rows].sort((a, b) => {
    const byTime = Date.parse(b.created_at) - Date.parse(a.created_at);
    return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
  });

  return rows.slice(filters.offset, filters.offset + filters.limit);
}

/**
 * Bulk history for pagination specs: `count` rows in the given workspace with
 * timestamps stepping one minute *backwards* from a fixed instant, so the i-th
 * seeded row is always the i-th row of a newest-first page — an offset
 * assertion can name exactly which rows a page must hold, on every run.
 *
 * Returned newest-first for the same reason.
 */
export function seedAuditRows(workspaceId: string, count: number): AuditLogItemDto[] {
  const base = Date.parse("2026-05-01T12:00:00.000Z");
  const seeded: AuditLogItemDto[] = [];

  for (let index = 0; index < count; index += 1) {
    const row: AuditLogItemDto = {
      id: nextAuditId(),
      workspace_id: workspaceId,
      actor_user_id: SEEDED_USER.userId,
      action: "member.role_changed",
      resource_type: "workspace_member",
      resource_id: null,
      metadata: { sequence: index },
      ip_address: null,
      created_at: new Date(base - index * 60_000).toISOString(),
    };

    seeded.push(row);
    auditRows = [...auditRows, row];
  }

  return seeded;
}

export function resetAuditLogStore(): void {
  auditRows = [...auditLogFixtures];
  minted = 0;
}
