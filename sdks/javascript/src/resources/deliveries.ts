import type { Transport } from "../transport";
import { paginate } from "../pagination";
import { streamDeliveries } from "../realtime";
import { AuthenticationRequiredError } from "../errors";
import {
  toDelivery,
  toDeliveryAttemptList,
  toDeliveryList,
  toReplayResult,
  type Delivery,
  type DeliveryAttempt,
  type DeliveryEvent,
  type ReplayResult,
} from "../models";

/** Durable statuses the list filter accepts (`failed` is never persisted). */
export const DELIVERY_STATUSES = ["pending", "success", "dead_letter"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export interface ListDeliveriesOptions {
  endpointId?: string;
  status?: DeliveryStatus;
  since?: string | Date;
  until?: string | Date;
  limit?: number;
}

function assertStatus(status: string | undefined): void {
  if (
    status !== undefined &&
    !DELIVERY_STATUSES.includes(status as DeliveryStatus)
  ) {
    throw new Error(
      `invalid status ${JSON.stringify(status)}; must be one of ` +
        `${DELIVERY_STATUSES.join(", ")} ('failed' is never persisted)`,
    );
  }
}

function toIso(value: string | Date | undefined): string | undefined {
  if (value === undefined) return undefined;
  return value instanceof Date ? value.toISOString() : value;
}

export class Deliveries {
  constructor(private readonly transport: Transport) {}

  /** A single page of deliveries. */
  async page(
    options: ListDeliveriesOptions & { offset?: number } = {},
  ): Promise<Delivery[]> {
    assertStatus(options.status);
    const response = await this.transport.send({
      method: "GET",
      path: "/deliveries",
      query: {
        endpoint_id: options.endpointId,
        status: options.status,
        since: toIso(options.since),
        until: toIso(options.until),
        limit: options.limit ?? 50,
        offset: options.offset ?? 0,
      },
    });
    return toDeliveryList(await response.json());
  }

  /** Auto-paginating async iterator over deliveries, newest first. */
  list(options: ListDeliveriesOptions = {}): AsyncGenerator<Delivery> {
    assertStatus(options.status); // fail fast, before iteration starts
    const limit = options.limit ?? 50;
    return paginate(
      (pageLimit, offset) =>
        this.page({ ...options, limit: pageLimit, offset }),
      limit,
    );
  }

  async get(deliveryId: string): Promise<Delivery> {
    const response = await this.transport.send({
      method: "GET",
      path: `/deliveries/${encodeURIComponent(deliveryId)}`,
    });
    return toDelivery(await response.json());
  }

  async attempts(deliveryId: string): Promise<DeliveryAttempt[]> {
    const response = await this.transport.send({
      method: "GET",
      path: `/deliveries/${encodeURIComponent(deliveryId)}/attempts`,
    });
    return toDeliveryAttemptList(await response.json());
  }

  /** Replay a failed delivery (clones the message). JWT-only. */
  async replay(deliveryId: string): Promise<ReplayResult> {
    if (!this.transport.isUserAuth) {
      throw new AuthenticationRequiredError(
        "replay requires user (JWT) authentication, not an API key — construct the " +
          "client with { accessToken }",
      );
    }
    const response = await this.transport.send({
      method: "POST",
      path: `/deliveries/${encodeURIComponent(deliveryId)}/replay`,
      idempotent: false,
    });
    return toReplayResult(await response.json());
  }

  /**
   * Live delivery events over `/ws/deliveries` (JWT-only). Requires a WebSocket
   * implementation: the global one on Node 22+, browsers and edge, or the optional
   * `ws` peer dependency on a runtime without one.
   */
  stream(): AsyncGenerator<DeliveryEvent> {
    return streamDeliveries(this.transport);
  }
}
