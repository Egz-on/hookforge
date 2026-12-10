import type {
  AlertNotificationDto,
  AlertNotificationListQueryDto,
  AlertRuleCreateDto,
  AlertRuleDto,
  AlertRuleUpdateDto,
} from "./dto";
import { apiRequest, type QueryValue, type RequestScope } from "./fetcher";
import {
  alertNotificationResponseSchema,
  alertRuleCreateSchema,
  alertRuleResponseSchema,
  alertRuleUpdateSchema,
} from "./schemas/alerts";
import { parseList } from "./schemas/parse";

/**
 * The alerting resource, as HTTP: rule CRUD plus the read-only notification
 * ledger the engine appends to when a rule fires.
 *
 * Writes are admin-gated server-side (403 below admin), and the domain — not
 * the edge — validates `channel`/`destination`, so a bad channel comes back as
 * a 422 with a *domain* code (`InvalidAlertChannelError`) rather than a
 * pydantic loc-list. `lib/api/errors` maps those codes onto the form fields.
 *
 * The rules list is unpaginated by contract; the notifications ledger pages by
 * `limit`/`offset`, newest first, like deliveries.
 */

const ALERT_RULES_PATH = "/api/v1/alert-rules";
const ALERT_NOTIFICATIONS_PATH = "/api/v1/alert-notifications";

function alertRulePath(id: string): string {
  return `${ALERT_RULES_PATH}/${encodeURIComponent(id)}`;
}

export function listAlertRules({ signal }: RequestScope = {}): Promise<AlertRuleDto[]> {
  return apiRequest(ALERT_RULES_PATH, {
    signal,
    parse: (data) => parseList(alertRuleResponseSchema, data),
  });
}

export function getAlertRule(id: string, { signal }: RequestScope = {}): Promise<AlertRuleDto> {
  return apiRequest(alertRulePath(id), {
    signal,
    parse: (data) => alertRuleResponseSchema.parse(data),
  });
}

export function createAlertRule(
  body: AlertRuleCreateDto,
  { signal }: RequestScope = {},
): Promise<AlertRuleDto> {
  return apiRequest(ALERT_RULES_PATH, {
    method: "POST",
    // Outbound validation too: the backend forbids unknown keys, so the schema
    // strip here is what keeps a stray field from becoming a round-trip 422.
    body: alertRuleCreateSchema.parse(body),
    signal,
    parse: (data) => alertRuleResponseSchema.parse(data),
  });
}

export function updateAlertRule(
  id: string,
  body: AlertRuleUpdateDto,
  { signal }: RequestScope = {},
): Promise<AlertRuleDto> {
  return apiRequest(alertRulePath(id), {
    method: "PATCH",
    body: alertRuleUpdateSchema.parse(body),
    signal,
    parse: (data) => alertRuleResponseSchema.parse(data),
  });
}

export async function deleteAlertRule(id: string, { signal }: RequestScope = {}): Promise<void> {
  await apiRequest<void>(alertRulePath(id), { method: "DELETE", signal });
}

export function listAlertNotifications(
  query: AlertNotificationListQueryDto,
  { signal }: RequestScope = {},
): Promise<AlertNotificationDto[]> {
  return apiRequest(ALERT_NOTIFICATIONS_PATH, {
    signal,
    query: query as Record<string, QueryValue>,
    parse: (data) => parseList(alertNotificationResponseSchema, data),
  });
}
