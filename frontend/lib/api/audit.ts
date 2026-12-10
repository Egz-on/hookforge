import type { AuditLogItemDto, AuditLogListQueryDto } from "./dto";
import { apiRequest, type QueryValue, type RequestScope } from "./fetcher";
import { auditLogItemSchema } from "./schemas/audit";
import { parseList } from "./schemas/parse";

/**
 * The audit ledger, as HTTP — one GET, because that is the whole resource: the
 * backend appends, admins read, and nothing edits an audit row from a browser
 * by design.
 *
 * Path-scoped like members and invitations: the route reads its workspace from
 * `/workspaces/{workspace_id}/audit-logs` and ignores the `X-Workspace-Id`
 * header, so `workspaceId` is explicit and the ambient header merely rides
 * along. Newest first, `limit`/`offset` paged (default 50, max 200), like every
 * other ledger in the contract.
 */

const WORKSPACES_PATH = "/api/v1/workspaces";

/** Path-encoded, so an id from a route param cannot escape into the URL's shape. */
function auditLogsPath(workspaceId: string): string {
  return `${WORKSPACES_PATH}/${encodeURIComponent(workspaceId)}/audit-logs`;
}

/**
 * The query as the *contract* declares it — snake_case `action`,
 * `resource_type`, `since`/`until`, `limit`/`offset`. `null` and `undefined`
 * are both dropped by `buildUrl`, so an unset filter simply does not appear in
 * the URL rather than travelling as the string "null".
 */
export function listAuditLogs(
  workspaceId: string,
  query: AuditLogListQueryDto,
  { signal }: RequestScope = {},
): Promise<AuditLogItemDto[]> {
  return apiRequest(auditLogsPath(workspaceId), {
    signal,
    // `AuditLogListQueryDto` is a record of optional scalars, which is exactly
    // what `query` accepts — the cast names that rather than widening the
    // parameter and losing the contract tie.
    query: query as Record<string, QueryValue>,
    parse: (data) => parseList(auditLogItemSchema, data),
  });
}
