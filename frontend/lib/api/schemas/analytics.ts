import { z } from "zod";

import type { AnalyticsOverviewDto, EndpointAnalyticsDto } from "../dto";

import { isoDateTime, type Expect, type Matches } from "./parse";

/**
 * The analytics read models, validated at the edge.
 *
 * Everything here is a scalar rollup — the contract exposes no time-series
 * shape, so there is nothing list-like to guard beyond the `failure_reasons`
 * map. The two nullable percentiles are the honest case, not the odd one: a
 * workspace with no completed deliveries has no latency to rank, and `null` is
 * the difference between "no data yet" and a 0ms nobody measured. The UI
 * renders them as "—" for the same reason `formatLatency` does.
 */

export const analyticsOverviewResponseSchema = z.object({
  endpoints_active: z.number().int().nonnegative(),
  endpoints_disabled: z.number().int().nonnegative(),
  failed_last_24h: z.number().int().nonnegative(),
  p50_latency_ms: z.number().int().nullable(),
  p95_latency_ms: z.number().int().nullable(),
  success_rate: z.number(),
  total_events: z.number().int().nonnegative(),
});

/**
 * `failure_reasons` is a reason-string → count map whose keys are the
 * analytics recorder's own coarse vocabulary ("5xx", "4xx",
 * "transport_error", "other") — deliberately NOT the live stream's per-status
 * "http_500" spelling; the two surfaces bucket differently. Kept as strings
 * rather than an enum for the same reason response statuses are: the backend
 * adding a reason must widen a chart legend, not blank the page.
 */
export const endpointAnalyticsResponseSchema = z.object({
  failure_reasons: z.record(z.string(), z.number().int()),
  last_failure: isoDateTime.nullable(),
  p50_latency_ms: z.number().int().nullable(),
  p95_latency_ms: z.number().int().nullable(),
  success_rate: z.number(),
  total_deliveries: z.number().int().nonnegative(),
});

type _OverviewMatchesContract = Expect<
  Matches<z.infer<typeof analyticsOverviewResponseSchema>, AnalyticsOverviewDto>
>;
type _EndpointAnalyticsMatchesContract = Expect<
  Matches<z.infer<typeof endpointAnalyticsResponseSchema>, EndpointAnalyticsDto>
>;
