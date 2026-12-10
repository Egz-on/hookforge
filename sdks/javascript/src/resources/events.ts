import type { Transport } from "../transport";
import { toEventSendResult, type EventSendResult } from "../models";

export interface SendOptions {
  idempotencyKey?: string;
}

export class Events {
  constructor(private readonly transport: Transport) {}

  /**
   * Send an event. Resolves to 202 (new) or, on an idempotency hit, 200 with
   * `duplicate: true` and the existing message.
   */
  async send(
    eventType: string,
    payload: Record<string, unknown>,
    options: SendOptions = {},
  ): Promise<EventSendResult> {
    const body: Record<string, unknown> = {
      event_type: eventType,
      payload,
    };
    if (options.idempotencyKey !== undefined) {
      body["idempotency_key"] = options.idempotencyKey;
    }
    // Safe to auto-retry only when an idempotency key was supplied.
    const response = await this.transport.send({
      method: "POST",
      path: "/events/send",
      body,
      idempotent: options.idempotencyKey !== undefined,
    });
    return toEventSendResult(await response.json());
  }
}
