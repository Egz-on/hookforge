import type { Transport } from "../transport";
import { paginate } from "../pagination";
import {
  toAlertNotificationList,
  toAlertRule,
  toAlertRuleList,
  type AlertNotification,
  type AlertRule,
} from "../models";

export interface CreateAlertRuleOptions {
  failureThreshold: number;
  windowMinutes: number;
  channel: string;
  destination: string;
  endpointId?: string | null;
}

export interface UpdateAlertRuleOptions {
  failureThreshold?: number;
  windowMinutes?: number;
  channel?: string;
  destination?: string;
  isActive?: boolean;
}

export class Alerts {
  constructor(private readonly transport: Transport) {}

  /** Create an alert rule. `endpointId` omitted/null applies it to every endpoint. */
  async create(options: CreateAlertRuleOptions): Promise<AlertRule> {
    const response = await this.transport.send({
      method: "POST",
      path: "/alert-rules",
      body: {
        failure_threshold: options.failureThreshold,
        window_minutes: options.windowMinutes,
        channel: options.channel,
        destination: options.destination,
        endpoint_id: options.endpointId ?? null,
      },
    });
    return toAlertRule(await response.json());
  }

  async list(): Promise<AlertRule[]> {
    const response = await this.transport.send({
      method: "GET",
      path: "/alert-rules",
    });
    return toAlertRuleList(await response.json());
  }

  async get(alertRuleId: string): Promise<AlertRule> {
    const response = await this.transport.send({
      method: "GET",
      path: `/alert-rules/${encodeURIComponent(alertRuleId)}`,
    });
    return toAlertRule(await response.json());
  }

  async update(
    alertRuleId: string,
    options: UpdateAlertRuleOptions = {},
  ): Promise<AlertRule> {
    const body: Record<string, unknown> = {};
    if (options.failureThreshold !== undefined) {
      body["failure_threshold"] = options.failureThreshold;
    }
    if (options.windowMinutes !== undefined) {
      body["window_minutes"] = options.windowMinutes;
    }
    if (options.channel !== undefined) body["channel"] = options.channel;
    if (options.destination !== undefined)
      body["destination"] = options.destination;
    if (options.isActive !== undefined) body["is_active"] = options.isActive;
    const response = await this.transport.send({
      method: "PATCH",
      path: `/alert-rules/${encodeURIComponent(alertRuleId)}`,
      body,
    });
    return toAlertRule(await response.json());
  }

  async delete(alertRuleId: string): Promise<void> {
    await this.transport.send({
      method: "DELETE",
      path: `/alert-rules/${encodeURIComponent(alertRuleId)}`,
    });
  }

  /** A single page of the notification ledger. */
  async notificationsPage(
    options: { limit?: number; offset?: number } = {},
  ): Promise<AlertNotification[]> {
    const response = await this.transport.send({
      method: "GET",
      path: "/alert-notifications",
      query: { limit: options.limit ?? 50, offset: options.offset ?? 0 },
    });
    return toAlertNotificationList(await response.json());
  }

  /** Auto-paginating async iterator over the notification ledger. */
  notifications(
    options: { limit?: number } = {},
  ): AsyncGenerator<AlertNotification> {
    const limit = options.limit ?? 50;
    return paginate(
      (pageLimit, offset) =>
        this.notificationsPage({ limit: pageLimit, offset }),
      limit,
    );
  }
}
