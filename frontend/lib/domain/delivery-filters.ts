import { z } from "zod";

import { deliveryStatusFilterSchema } from "@/lib/api/schemas/deliveries";

/**
 * The deliveries view's filters, and the boundary that treats a URL as what it
 * is: input from outside the app.
 *
 * The filters live in the query string so a filtered board is shareable and
 * survives a reload — but `?status=<script>&endpoint_id=…` is a string anybody
 * can type, and it feeds both an API request and a TanStack Query key. So the
 * search params are parsed through a schema on the way *in*, and the parsed
 * object is the only thing the rest of the app ever sees.
 *
 * The parse is deliberately forgiving rather than throwing: a link with one
 * unreadable parameter should show the deliveries with that filter dropped, not
 * an error page. What it must never do is forward the unreadable value, and that
 * is what `safeParse` per field buys.
 */

/** The contract's page size. 200 is the server's cap; 50 is its default. */
export const DELIVERIES_PAGE_SIZE = 50;

export type DeliveryStatusFilter = z.infer<typeof deliveryStatusFilterSchema>;

/** The three the API can query. `retrying` and `failed` are derived and unfilterable. */
export const DELIVERY_STATUS_FILTERS: readonly DeliveryStatusFilter[] =
  deliveryStatusFilterSchema.options;

/**
 * `null` is "no filter", not "unset". A single meaning per field keeps the query
 * key stable: `{ status: null }` and `{}` would be two cache entries for one
 * view, and the second visit would refetch what the first already had.
 */
export interface DeliveryFilters {
  readonly status: DeliveryStatusFilter | null;
  readonly endpointId: string | null;
  /** Inclusive lower bound on the *event's* creation time, as the backend applies it. */
  readonly since: string | null;
  /** Exclusive upper bound. */
  readonly until: string | null;
}

export const NO_DELIVERY_FILTERS: DeliveryFilters = {
  status: null,
  endpointId: null,
  since: null,
  until: null,
};

/** The search-param names, quoted once so the reader and the writer cannot drift. */
export const DELIVERY_FILTER_PARAMS = {
  status: "status",
  endpointId: "endpoint_id",
  since: "since",
  until: "until",
} as const;

const uuidSchema = z.uuid();

/**
 * A date range field. The form supplies `<input type="date">` values
 * (`2026-07-21`), the contract wants a `date-time`, and a shared link may carry
 * either — so both are accepted and normalised to an instant on the way to the
 * API. Anything else is dropped.
 */
const instantSchema = z.string().refine((value) => !Number.isNaN(Date.parse(value)));

function read<T>(schema: z.ZodType<T>, value: string | null | undefined): T | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Takes anything with a `get` — `URLSearchParams`, Next's `ReadonlyURLSearchParams`
 * — rather than one of them specifically, so a test can hand in a plain map and
 * the two Next types do not have to be named in `lib/`.
 */
export interface ParamReader {
  get(name: string): string | null;
}

export function readDeliveryFilters(params: ParamReader): DeliveryFilters {
  return {
    status: read(deliveryStatusFilterSchema, params.get(DELIVERY_FILTER_PARAMS.status)),
    endpointId: read(uuidSchema, params.get(DELIVERY_FILTER_PARAMS.endpointId)),
    since: read(instantSchema, params.get(DELIVERY_FILTER_PARAMS.since)),
    until: read(instantSchema, params.get(DELIVERY_FILTER_PARAMS.until)),
  };
}

/**
 * The inverse, and the thing the URL bar shows.
 *
 * Empty filters produce an empty string rather than `?status=&endpoint_id=`, so
 * clearing the form gets the address back to `/deliveries` — a URL somebody can
 * read — instead of a row of empty parameters. The order is fixed by the object
 * below rather than by insertion, so two identical filter sets always spell the
 * same URL and the browser's history does not fill with equivalent entries.
 */
export function writeDeliveryFilters(filters: DeliveryFilters): string {
  const params = new URLSearchParams();

  if (filters.status !== null) params.set(DELIVERY_FILTER_PARAMS.status, filters.status);
  if (filters.endpointId !== null)
    params.set(DELIVERY_FILTER_PARAMS.endpointId, filters.endpointId);
  if (filters.since !== null) params.set(DELIVERY_FILTER_PARAMS.since, filters.since);
  if (filters.until !== null) params.set(DELIVERY_FILTER_PARAMS.until, filters.until);

  return params.toString();
}

export function hasDeliveryFilters(filters: DeliveryFilters): boolean {
  return Object.values(filters).some((value) => value !== null);
}

/**
 * A `<input type="date">` value (`2026-07-21`) has no time and no zone, so
 * `Date.parse` reads it as **UTC midnight** while the same string typed into a
 * datetime field would be local. Rather than leave that difference to whichever
 * browser is asking, a bare date is expanded here: `since` to the start of that
 * local day, `until` to the start of the *next* one — which is exactly the
 * half-open range the backend applies (`since` inclusive, `until` exclusive), so
 * "until 21 July" includes the 21st.
 */
const BARE_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function toInstant(value: string, bound: "since" | "until"): string {
  if (!BARE_DATE.test(value)) return new Date(value).toISOString();

  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const local = new Date(year, month - 1, bound === "until" ? day + 1 : day);

  return local.toISOString();
}

/** The other direction: an instant back into what a `type="date"` input can show. */
export function toDateInputValue(value: string | null, bound: "since" | "until"): string {
  if (value === null) return "";

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";

  // `until` was widened to the start of the following day on the way out, so the
  // day the user actually chose is one step back.
  if (bound === "until") parsed.setDate(parsed.getDate() - 1);

  const month = `${parsed.getMonth() + 1}`.padStart(2, "0");
  const day = `${parsed.getDate()}`.padStart(2, "0");

  return `${parsed.getFullYear()}-${month}-${day}`;
}

/**
 * Whether a streamed outcome could change what this filtered view shows — the
 * question behind the board's "new outcomes" count.
 *
 * `null` means *the stream cannot say*: the date bounds filter on when the
 * **event** was created, and an outcome frame carries only when it was
 * received, so with either bound set no frame can be placed inside or outside
 * the view. The caller shows no count at all then, rather than a guess.
 *
 * Status maps from the frame's outcome to the durable status the row holds once
 * it lands: a `failed` attempt leaves its delivery `pending` (back off, retry),
 * and the two terminal outcomes are their own status.
 */
export function outcomeMatchesFilters(
  event: { readonly endpointId: string; readonly state: string },
  filters: DeliveryFilters,
): boolean | null {
  if (filters.since !== null || filters.until !== null) return null;
  if (filters.endpointId !== null && event.endpointId !== filters.endpointId) return false;
  if (filters.status === null) return true;

  const landsAs = event.state === "failed" ? "pending" : event.state;
  return landsAs === filters.status;
}
