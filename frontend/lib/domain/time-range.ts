import { z } from "zod";

import { toInstant, type ParamReader } from "./delivery-filters";

/**
 * The analytics window, as view-model state.
 *
 * The contract has no time-range parameter — `/analytics/overview` answers for
 * its own fixed windows — so this range governs only what the client *derives*:
 * which slice of `GET /deliveries` the charts bucket. It still lives in the URL
 * (like `DeliveryFilters`) because a chart someone screenshots and shares
 * should mean the same window to the person who opens the link.
 *
 * Flat shape with `null` fields rather than a discriminated union, for the same
 * reason `DeliveryFilters` has them: the range is a query key, and structural
 * hashing needs every field present in every variant. `since`/`until` are
 * meaningful only when `preset === "custom"` and null otherwise.
 */

export type TimeRangePreset = "1h" | "24h" | "7d" | "custom";

export interface TimeRange {
  readonly preset: TimeRangePreset;
  /** Custom bounds as validated instant strings; null under a named preset. */
  readonly since: string | null;
  readonly until: string | null;
}

export const DEFAULT_TIME_RANGE: TimeRange = { preset: "24h", since: null, until: null };

/** The picker's segments, in display order. `custom` appears once bounds exist. */
export const TIME_RANGE_PRESETS = ["1h", "24h", "7d"] as const;

export const TIME_RANGE_PARAMS = {
  preset: "range",
  since: "from",
  until: "to",
} as const;

const PRESET_MS: Record<Exclude<TimeRangePreset, "custom">, number> = {
  "1h": 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};

const presetSchema = z.enum(["1h", "24h", "7d", "custom"]);
const instantSchema = z.string().refine((value) => !Number.isNaN(Date.parse(value)));

/**
 * Read the range off the URL, dropping anything unreadable — the address bar is
 * user input, and a value that does not survive validation is discarded rather
 * than repaired. A `custom` without two valid bounds falls back to the default:
 * half a custom range is not a smaller custom range, it is a broken link.
 */
export function readTimeRange(params: ParamReader): TimeRange {
  const preset = presetSchema.safeParse(params.get(TIME_RANGE_PARAMS.preset) ?? "");
  if (!preset.success) return DEFAULT_TIME_RANGE;

  if (preset.data !== "custom") {
    return { preset: preset.data, since: null, until: null };
  }

  const since = instantSchema.safeParse(params.get(TIME_RANGE_PARAMS.since) ?? "");
  const until = instantSchema.safeParse(params.get(TIME_RANGE_PARAMS.until) ?? "");
  if (!since.success || !until.success) return DEFAULT_TIME_RANGE;
  if (Date.parse(since.data) >= Date.parse(until.data)) return DEFAULT_TIME_RANGE;

  return { preset: "custom", since: since.data, until: until.data };
}

/** Serialise for the URL; `""` when the range is the default (a clean address). */
export function writeTimeRange(range: TimeRange): string {
  if (range.preset === DEFAULT_TIME_RANGE.preset && range.preset !== "custom") return "";

  const params = new URLSearchParams();
  params.set(TIME_RANGE_PARAMS.preset, range.preset);
  if (range.preset === "custom" && range.since !== null && range.until !== null) {
    params.set(TIME_RANGE_PARAMS.since, range.since);
    params.set(TIME_RANGE_PARAMS.until, range.until);
  }
  return params.toString();
}

export interface ResolvedTimeRange {
  /** Inclusive lower bound, epoch ms. */
  readonly sinceMs: number;
  /** Exclusive upper bound, epoch ms. */
  readonly untilMs: number;
}

/**
 * Pin a range to concrete instants. The clock is a parameter with a default for
 * the usual reason: "one hour ago" is not a pure function of the range, and a
 * caller deriving buckets should resolve once so the axis and the query agree
 * on the same "now".
 */
export function resolveTimeRange(range: TimeRange, now: number = Date.now()): ResolvedTimeRange {
  if (range.preset === "custom" && range.since !== null && range.until !== null) {
    return {
      sinceMs: Date.parse(toInstant(range.since, "since")),
      untilMs: Date.parse(toInstant(range.until, "until")),
    };
  }
  const span = PRESET_MS[range.preset === "custom" ? "24h" : range.preset];
  return { sinceMs: now - span, untilMs: now };
}
