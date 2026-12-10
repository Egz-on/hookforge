import type { AuditFilters } from "@/lib/domain/audit-filters";

/**
 * Every cache address the audit slice uses — one, because the resource is one
 * GET: the backend appends, admins read, nothing has a detail route.
 *
 * The filters are **part of the list key**, the deliveries decision restated: a
 * filter change has to be a *new* query with its own cache entry, not an
 * in-place mutation of the previous result — otherwise going back to a previous
 * filter refetches instead of hitting a warm cache, and two overlapping filter
 * changes can race so the slower request's rows land under the faster one's
 * label.
 *
 * `AuditFilters` is a plain record of `string | null` — never optional fields —
 * so TanStack's structural hashing is stable: `{ action: null }` and `{}` would
 * hash differently and split one view across two entries. Deliberately not
 * workspace-scoped: `WorkspaceProvider` invalidates everything outside the
 * `session` namespace on a workspace switch.
 */
export const auditKeys = {
  all: ["audit"] as const,
  list: (filters: AuditFilters) => [...auditKeys.all, "list", filters] as const,
};
