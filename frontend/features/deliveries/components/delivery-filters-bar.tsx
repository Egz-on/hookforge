"use client";

import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { STATE_LABEL } from "@/components/ui/status-pill";
import {
  DELIVERY_STATUS_FILTERS,
  hasDeliveryFilters,
  toDateInputValue,
  type DeliveryFilters,
  type DeliveryStatusFilter,
} from "@/lib/domain/delivery-filters";
import type { Endpoint } from "@/lib/domain/types";

/**
 * The filter bar, and the one place the console admits that the wire can be
 * queried on less than it can display.
 *
 * `DeliveryStatusFilter` accepts **three** values; a row can render five. The
 * two derived states — `retrying` (a `pending` row in backoff) and `failed` (a
 * status the engine never persists) — are not offered here, because the server
 * cannot query them: `?status=retrying` is a 422 at FastAPI's edge, and a filter
 * that returned an empty list would hide exactly the failures somebody came
 * looking for.
 *
 * The asymmetry is stated in the help text rather than hidden, because a user
 * who has just seen an amber "Retrying" pill will look for it in this dropdown.
 */

export interface DeliveryFiltersBarProps {
  value: DeliveryFilters;
  onChange(next: DeliveryFilters): void;
  onClear(): void;
  endpoints: readonly Endpoint[];
}

/** The three the API can answer, labelled the way the pills label them. */
const STATUS_LABEL: Record<DeliveryStatusFilter, string> = {
  pending: STATE_LABEL.pending,
  success: STATE_LABEL.success,
  dead_letter: STATE_LABEL.dead_letter,
};

const ANY = "";

export function DeliveryFiltersBar({
  value,
  onChange,
  onClear,
  endpoints,
}: DeliveryFiltersBarProps) {
  const active = hasDeliveryFilters(value);

  return (
    // A `search` landmark rather than a bare div: it is a distinct region of the
    // page and the one a keyboard user jumps to when they want to change what
    // the table below is showing.
    // The page's hero surface in the Stream language: the same glow panel the
    // dashboard leads with, because on this page the view *is* the headline.
    <search className="border-hairline hf-glow flex flex-col gap-5 rounded-3xl border p-5 md:p-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Status" help="Retrying and failed are derived — the API cannot query them.">
          {(control) => (
            <Select
              {...control}
              value={value.status ?? ANY}
              onChange={(event) =>
                onChange({
                  ...value,
                  status:
                    event.target.value === ANY
                      ? null
                      : (event.target.value as DeliveryStatusFilter),
                })
              }
            >
              <option value={ANY}>Any status</option>
              {DELIVERY_STATUS_FILTERS.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABEL[status]}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <Field label="Endpoint">
          {(control) => (
            <Select
              {...control}
              value={value.endpointId ?? ANY}
              onChange={(event) =>
                onChange({
                  ...value,
                  endpointId: event.target.value === ANY ? null : event.target.value,
                })
              }
            >
              <option value={ANY}>Any endpoint</option>
              {endpoints.map((endpoint) => (
                <option key={endpoint.id} value={endpoint.id}>
                  {endpoint.url}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <Field label="From" help="Filters on when the event was created.">
          {(control) => (
            <Input
              {...control}
              type="date"
              value={toDateInputValue(value.since, "since")}
              onChange={(event) =>
                onChange({ ...value, since: event.target.value === "" ? null : event.target.value })
              }
            />
          )}
        </Field>

        <Field label="To" help="Inclusive — the whole day is covered.">
          {(control) => (
            <Input
              {...control}
              type="date"
              value={toDateInputValue(value.until, "until")}
              onChange={(event) =>
                onChange({ ...value, until: event.target.value === "" ? null : event.target.value })
              }
            />
          )}
        </Field>
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="text-faint text-[12px]">
          The filters live in the URL — this view is shareable and survives a reload.
        </p>

        {/* Rendered only when there is something to clear, rather than disabled:
            a permanently greyed control is a permanent question about why. */}
        {active ? (
          <button
            type="button"
            onClick={onClear}
            className="hf-press bg-raised text-text hover:text-accent-text h-8 shrink-0 rounded-full px-3.5 text-[12.5px] font-medium"
          >
            Clear filters
          </button>
        ) : null}
      </div>
    </search>
  );
}
