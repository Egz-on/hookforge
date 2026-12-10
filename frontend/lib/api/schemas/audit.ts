import { z } from "zod";

import type { AuditLogItemDto } from "../dto";

import { isoDateTime, type Expect, type Matches } from "./parse";

/**
 * `/api/v1/workspaces/{workspace_id}/audit-logs`, validated at the edge.
 *
 * Read-only by construction — the ledger is append-only and the appender is the
 * backend, so this file has no request schema at all. The list's filters travel
 * as query parameters (`AuditLogListQueryDto`), which `buildUrl` serialises
 * without a zod pass, the same as every other ledger.
 */

/**
 * One audit row. `action` and `resource_type` stay free strings for the usual
 * anti-drift reason: the set grows with every phase (`invitation.created`,
 * `member.role_changed`, …) and an enum here would blank the whole ledger the
 * day the backend records something new — the one page whose job is to show
 * exactly that.
 *
 * `metadata` is a record of unknowns rather than `z.any()`: the shape is the
 * backend's to choose per action, but "a JSON object" is still a contract fact
 * worth enforcing — a string or an array here is a contract break, not a
 * payload. `resource_id` is a plain nullable string, not a UUID: the contract
 * does not promise a format, and some resources are named rather than numbered.
 */
export const auditLogItemSchema = z.object({
  action: z.string(),
  actor_user_id: z.uuid(),
  created_at: isoDateTime,
  id: z.uuid(),
  ip_address: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  resource_id: z.string().nullable(),
  resource_type: z.string(),
  workspace_id: z.uuid(),
});

type _AuditLogItemMatchesContract = Expect<
  Matches<z.infer<typeof auditLogItemSchema>, AuditLogItemDto>
>;
