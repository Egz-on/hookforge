import type { AlertRuleCreateDto, AlertRuleDto, AlertRuleUpdateDto } from "@/lib/api/dto";

import { ENDPOINT_IDS } from "./endpoints";

/**
 * The alert-rule directory — mutable, like the endpoint store, because Phase 4
 * writes it: creating a rule has to appear in the next list read, a PATCH has
 * to persist, a DELETE has to remove. Two seeded rows cover the two scopes a
 * rule can have (one endpoint vs the whole workspace) and both activity
 * states, so a list render exercises every row shape without composing data.
 */

export const ALERT_RULE_IDS = {
  opsFailures: "d2a91c47-8e63-4b05-9f12-6c3e7a58b104",
  workspaceWide: "1f6b3d82-4a09-4c57-b8e6-05d2c9a1f473",
} as const;

export const alertRuleFixtures = [
  {
    id: ALERT_RULE_IDS.opsFailures,
    endpoint_id: ENDPOINT_IDS.ops,
    failure_threshold: 5,
    window_minutes: 10,
    channel: "email",
    destination: "ops@example.com",
    is_active: true,
    created_at: "2026-07-10T09:00:00.000Z",
  },
  {
    // Workspace-wide (`endpoint_id: null`) and switched off — the row that
    // proves the list renders scope and activity rather than assuming them.
    id: ALERT_RULE_IDS.workspaceWide,
    endpoint_id: null,
    failure_threshold: 50,
    window_minutes: 60,
    channel: "email",
    destination: "oncall@example.com",
    is_active: false,
    created_at: "2026-07-12T14:30:00.000Z",
  },
] satisfies AlertRuleDto[];

let rules: AlertRuleDto[] = [...alertRuleFixtures];

export function listAlertRuleRows(): AlertRuleDto[] {
  return [...rules];
}

export function findAlertRuleRow(id: string): AlertRuleDto | null {
  return rules.find((rule) => rule.id === id) ?? null;
}

export function createAlertRuleRow(body: AlertRuleCreateDto): AlertRuleDto {
  const rule: AlertRuleDto = {
    id: crypto.randomUUID(),
    endpoint_id: body.endpoint_id ?? null,
    failure_threshold: body.failure_threshold,
    window_minutes: body.window_minutes,
    channel: body.channel,
    destination: body.destination,
    is_active: true,
    created_at: new Date().toISOString(),
  };

  rules = [rule, ...rules];
  return rule;
}

/**
 * PATCH semantics: absent/null fields keep their value. `endpoint_id` is not
 * even accepted here — the contract makes scope create-only, and the handler
 * 422s a body that tries.
 */
export function updateAlertRuleRow(id: string, patch: AlertRuleUpdateDto): AlertRuleDto | null {
  const existing = findAlertRuleRow(id);
  if (existing === null) return null;

  const updated: AlertRuleDto = {
    ...existing,
    ...(patch.failure_threshold == null ? null : { failure_threshold: patch.failure_threshold }),
    ...(patch.window_minutes == null ? null : { window_minutes: patch.window_minutes }),
    ...(patch.channel == null ? null : { channel: patch.channel }),
    ...(patch.destination == null ? null : { destination: patch.destination }),
    ...(patch.is_active == null ? null : { is_active: patch.is_active }),
  };

  rules = rules.map((rule) => (rule.id === id ? updated : rule));
  return updated;
}

export function deleteAlertRuleRow(id: string): boolean {
  const before = rules.length;
  rules = rules.filter((rule) => rule.id !== id);
  return rules.length < before;
}

export function resetAlertRuleStore(): void {
  rules = [...alertRuleFixtures];
}
