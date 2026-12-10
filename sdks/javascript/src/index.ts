/**
 * Hookforge — official JavaScript/TypeScript SDK.
 *
 *   import { Hookforge } from "hookforge";
 *
 *   const hf = new Hookforge({ apiKey: "hf_live_...", baseUrl: "https://hooks.you.com" });
 *   const result = await hf.events.send("order.created", { orderId: 456, amount: 99.99 });
 *   // result.messageId, result.deliveryIds, result.duplicate
 *
 * Verify an inbound webhook (Node / edge — never in the browser):
 *
 *   import { webhooks, SignatureVerificationError } from "hookforge";
 *   const event = await webhooks.verify(rawBody, req.headers["x-hookforge-signature"], secret);
 */

import { Transport } from "./transport";
import { webhooks } from "./webhooks";
import { Events } from "./resources/events";
import { Endpoints } from "./resources/endpoints";
import { ApiKeys } from "./resources/apiKeys";
import { Alerts } from "./resources/alerts";
import { Deliveries } from "./resources/deliveries";
import { Analytics } from "./resources/analytics";
import { Auth } from "./resources/auth";

export interface HookforgeOptions {
  /** API key (machine integrations): `Authorization: ApiKey ...`. */
  apiKey?: string;
  /** Access JWT (unlocks replay + stream): `Authorization: Bearer ...`. */
  accessToken?: string;
  /** Workspace selection for JWT users with multiple memberships. */
  workspaceId?: string;
  /** Base URL of your Hookforge deployment. Defaults to `http://localhost:8000`. */
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  /** Custom fetch (tests, proxies, non-standard runtimes). Defaults to global fetch. */
  fetch?: typeof fetch;
}

const DEFAULT_BASE_URL = "http://localhost:8000";

/**
 * The Hookforge client. Authenticate with `apiKey` (machine integrations) or
 * `accessToken` (JWT — the only mode that unlocks `deliveries.replay` /
 * `deliveries.stream`). `baseUrl` defaults to the local self-hosted address; point it
 * at your deployment in production. TLS is always verified.
 */
export class Hookforge {
  readonly events: Events;
  readonly endpoints: Endpoints;
  readonly apiKeys: ApiKeys;
  readonly alerts: Alerts;
  readonly deliveries: Deliveries;
  readonly analytics: Analytics;
  readonly auth: Auth;
  /** Signature verification helper — no client/network needed. */
  readonly webhooks = webhooks;

  constructor(options: HookforgeOptions = {}) {
    if (options.apiKey !== undefined && options.accessToken !== undefined) {
      throw new Error("provide either apiKey or accessToken, not both");
    }
    const transport = new Transport({
      baseUrl: options.baseUrl ?? DEFAULT_BASE_URL,
      apiKey: options.apiKey,
      accessToken: options.accessToken,
      workspaceId: options.workspaceId,
      timeoutMs: options.timeoutMs,
      maxRetries: options.maxRetries,
      fetch: options.fetch,
    });
    this.events = new Events(transport);
    this.endpoints = new Endpoints(transport);
    this.apiKeys = new ApiKeys(transport);
    this.alerts = new Alerts(transport);
    this.deliveries = new Deliveries(transport);
    this.analytics = new Analytics(transport);
    this.auth = new Auth(transport);
  }
}

export { VERSION, HOOKFORGE_API_VERSION } from "./version";
export { webhooks } from "./webhooks";
export { verify } from "./webhooks";

export {
  HookforgeError,
  APIError,
  AuthenticationError,
  PermissionDeniedError,
  NotFoundError,
  ConflictError,
  PayloadTooLargeError,
  ApiValidationError,
  RateLimitError,
  ServerError,
  TransportError,
  AuthenticationRequiredError,
  SignatureVerificationError,
} from "./errors";

export type {
  EventSendResult,
  Endpoint,
  EndpointCreated,
  ApiKey,
  ApiKeyCreated,
  Delivery,
  DeliveryAttempt,
  DeliveryEvent,
  ReplayResult,
  AnalyticsOverview,
  EndpointAnalytics,
  AlertRule,
  AlertNotification,
  TokenPair,
  RegisterResult,
} from "./models";

export type { SendOptions } from "./resources/events";
export type {
  CreateEndpointOptions,
  UpdateEndpointOptions,
} from "./resources/endpoints";
export type { CreateApiKeyOptions } from "./resources/apiKeys";
export type {
  CreateAlertRuleOptions,
  UpdateAlertRuleOptions,
} from "./resources/alerts";
export type {
  ListDeliveriesOptions,
  DeliveryStatus,
} from "./resources/deliveries";
