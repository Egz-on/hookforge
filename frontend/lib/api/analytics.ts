import type { AnalyticsOverviewDto, EndpointAnalyticsDto } from "./dto";
import { apiRequest, type RequestScope } from "./fetcher";
import {
  analyticsOverviewResponseSchema,
  endpointAnalyticsResponseSchema,
} from "./schemas/analytics";

/**
 * The analytics resource, as HTTP.
 *
 * Two scalar reads and no parameters, which is the whole contract: the backend
 * answers from sealed daily rollups merged with the live last-24h window, and
 * exposes no time-series shape at all. The charts that *look* like series are
 * derived one layer up from `GET /deliveries` over `since`/`until` — these two
 * calls are the authoritative headline numbers those charts sit under.
 */

const ANALYTICS_PATH = "/api/v1/analytics";

export function getAnalyticsOverview({ signal }: RequestScope = {}): Promise<AnalyticsOverviewDto> {
  return apiRequest(`${ANALYTICS_PATH}/overview`, {
    signal,
    parse: (data) => analyticsOverviewResponseSchema.parse(data),
  });
}

/**
 * Per-endpoint rollup. A foreign or unknown id answers 404 — the same
 * anti-enumeration answer every workspace-scoped resource gives — so callers
 * treat "not found" as "not yours" without distinguishing.
 */
export function getEndpointAnalytics(
  endpointId: string,
  { signal }: RequestScope = {},
): Promise<EndpointAnalyticsDto> {
  return apiRequest(`${ANALYTICS_PATH}/endpoints/${encodeURIComponent(endpointId)}`, {
    signal,
    parse: (data) => endpointAnalyticsResponseSchema.parse(data),
  });
}
