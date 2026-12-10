import type { Transport } from "../transport";
import {
  toAnalyticsOverview,
  toEndpointAnalytics,
  type AnalyticsOverview,
  type EndpointAnalytics,
} from "../models";

export class Analytics {
  constructor(private readonly transport: Transport) {}

  async overview(): Promise<AnalyticsOverview> {
    const response = await this.transport.send({
      method: "GET",
      path: "/analytics/overview",
    });
    return toAnalyticsOverview(await response.json());
  }

  async endpoint(endpointId: string): Promise<EndpointAnalytics> {
    const response = await this.transport.send({
      method: "GET",
      path: `/analytics/endpoints/${encodeURIComponent(endpointId)}`,
    });
    return toEndpointAnalytics(await response.json());
  }
}
