import { z } from "zod";

import type { AuditLogListQueryDto } from "@/lib/api/dto";

import type { ParamReader } from "./delivery-filters";

/**
 * The audit view's filters, and the boundary that treats a URL as what it is:
 * input from outside the app.
 *
 * The filters live in the query string so a filtered ledger is shareable and
 * survives a reload — but `?action=<script>&resource_type=…` is a string
 * anybody can type, and it feeds both an API request and a TanStack Query key.
 * So the search params are parsed on the way *in*, and the parsed object is the
 * only thing the rest of the app ever sees. The parse is forgiving rather than
 * throwing: a link with one unreadable parameter shows the ledger with that
 * filter dropped, not an error page. What it must never do is forward the
 * unreadable value.
 */

/**
 * The verbs Phase 6 writes, backend-verbatim (`AuditActions` in the use cases).
 * Locked to a list rather than accepting any string because the values feed a
 * `<select>` and a query key — the *display* side of the ledger stays a free
 * string precisely so an unknown future verb still renders; the *filter* side
 * can only usefully offer verbs the backend has actually written.
 */
export const AUDIT_ACTIONS = [
  "invitation.created",
  "invitation.accepted",
  "invitation.revoked",
  "member.role_changed",
  "member.removed",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/**
 * Backend-verbatim too — `"workspace_member"`, never a friendlier `"member"`:
 * the value goes on the wire as `resource_type` and the repository compares it
 * literally. Humanising happens in a label map, not in the vocabulary.
 */
export const AUDIT_RESOURCE_TYPES = ["invitation", "workspace_member"] as const;

export type AuditResourceType = (typeof AUDIT_RESOURCE_TYPES)[number];

/**
 * `null` is "no filter", not "unset". A single meaning per field keeps the
 * query key stable: `{ action: null }` and `{}` would be two cache entries for
 * one view, and the second visit would refetch what the first already had.
 *
 * `from`/`to` are bare `YYYY-MM-DD` strings — the day the user picked, in their
 * own calendar. `toAuditQuery` below owns turning a day into the half-open
 * instant range the backend applies.
 */
export interface AuditFilters {
  readonly action: string | null;
  readonly resourceType: string | null;
  readonly from: string | null;
  readonly to: string | null;
}

export const NO_AUDIT_FILTERS: AuditFilters = {
  action: null,
  resourceType: null,
  from: null,
  to: null,
};

/** The search-param names, quoted once so the reader and the writer cannot drift. */
export const AUDIT_FILTER_PARAMS = {
  action: "action",
  resourceType: "resource_type",
  from: "from",
  to: "to",
} as const;

const actionSchema = z.enum(AUDIT_ACTIONS);
const resourceTypeSchema = z.enum(AUDIT_RESOURCE_TYPES);

const BARE_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A calendar day, and nothing looser: the pickers emit bare dates, so a full
 * instant in the URL is not something this app wrote. The check round-trips
 * the components through a `Date` and demands they survive, because that is
 * what drops a well-shaped impossibility like `2026-02-31` — V8 happily
 * *parses* it (rolling into March), so "did it parse" is not the question;
 * "is it the day it claims to be" is. The same trip also rejects years
 * 0001–0099, which `new Date(year, …)` reads as 1900+year.
 *
 * Exported for the `DateRangePicker`, which validates its drafts with this
 * exact predicate: a `<input type="date">` happily emits `0026-07-21`, and if
 * the picker's Apply and this reader disagreed, the applied filter would
 * silently vanish on the next URL read. The invariant is picker-Apply ⇒
 * codec-accepts, and sharing the function is what keeps it true.
 */
export function isBareDate(value: string): boolean {
  if (!BARE_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const parsed = new Date(year, month - 1, day);
  return (
    parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day
  );
}

const bareDateSchema = z.string().refine(isBareDate);

function read<T>(schema: z.ZodType<T>, value: string | null): T | null {
  if (value === null || value === "") return null;
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function readAuditFilters(params: ParamReader): AuditFilters {
  return {
    action: read(actionSchema, params.get(AUDIT_FILTER_PARAMS.action)),
    resourceType: read(resourceTypeSchema, params.get(AUDIT_FILTER_PARAMS.resourceType)),
    from: read(bareDateSchema, params.get(AUDIT_FILTER_PARAMS.from)),
    to: read(bareDateSchema, params.get(AUDIT_FILTER_PARAMS.to)),
  };
}

/**
 * The inverse, and the thing the URL bar shows.
 *
 * Empty filters produce an empty string rather than `?action=&resource_type=`,
 * so clearing the form gets the address back to `/settings/audit` — a URL
 * somebody can read. The order is fixed here rather than by insertion, so two
 * identical filter sets always spell the same URL.
 */
export function writeAuditFilters(filters: AuditFilters): string {
  const params = new URLSearchParams();

  if (filters.action !== null) params.set(AUDIT_FILTER_PARAMS.action, filters.action);
  if (filters.resourceType !== null)
    params.set(AUDIT_FILTER_PARAMS.resourceType, filters.resourceType);
  if (filters.from !== null) params.set(AUDIT_FILTER_PARAMS.from, filters.from);
  if (filters.to !== null) params.set(AUDIT_FILTER_PARAMS.to, filters.to);

  return params.toString();
}

export function hasAuditFilters(filters: AuditFilters): boolean {
  return Object.values(filters).some((value) => value !== null);
}

/**
 * A bare date expanded to the instant a bound actually means. `plusDays` is the
 * whole difference between the two bounds: the constructor is called with local
 * components, so the result is *local* midnight — not the UTC midnight
 * `Date.parse` would read a bare date as, which lands on the previous evening
 * for anyone west of Greenwich.
 */
function toDayInstant(value: string, plusDays: 0 | 1): string {
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, day + plusDays).toISOString();
}

/**
 * View-model filters → the contract's query, offset-paged.
 *
 * The date bounds are widened here rather than in the picker, because "to 21
 * July" has to mean *through* the 21st and the backend treats `until` as
 * **exclusive** (`created_at < until`): `from` becomes the start of that local
 * day, `to` becomes the start of the *next* local day — the half-open range in
 * which the chosen last day is still inside. `null` is dropped by `buildUrl`
 * rather than sent as the string "null", so an unset filter simply does not
 * appear in the URL — the same spread-conditional idiom the deliveries query
 * uses.
 */
export function toAuditQuery(
  filters: AuditFilters,
  offset: number,
  limit: number,
): AuditLogListQueryDto {
  return {
    limit,
    offset,
    ...(filters.action === null ? null : { action: filters.action }),
    ...(filters.resourceType === null ? null : { resource_type: filters.resourceType }),
    ...(filters.from === null ? null : { since: toDayInstant(filters.from, 0) }),
    ...(filters.to === null ? null : { until: toDayInstant(filters.to, 1) }),
  };
}
