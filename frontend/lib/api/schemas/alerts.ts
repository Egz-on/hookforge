import { z } from "zod";

import {
  MAX_CHANNEL_LENGTH,
  MAX_DESTINATION_LENGTH,
  MAX_FAILURE_THRESHOLD,
  MAX_WINDOW_MINUTES,
  MIN_FAILURE_THRESHOLD,
  MIN_WINDOW_MINUTES,
} from "@/lib/contract-limits";

import type {
  AlertNotificationDto,
  AlertRuleCreateDto,
  AlertRuleDto,
  AlertRuleUpdateDto,
} from "../dto";

import { isoDateTime, type Expect, type Matches } from "./parse";

/**
 * The alerting resource, validated at the edge.
 *
 * `channel` is a bounded free string on the wire, not an enum — the domain
 * validates it server-side (`InvalidAlertChannelError` → 422) and today accepts
 * only "email". The schema deliberately mirrors the contract rather than the
 * domain: an enum here would 422 locally the day the backend learns "slack",
 * which is exactly the drift the free string exists to avoid. The form layer is
 * where a curated `<select>` narrows the choice.
 */

export const alertRuleResponseSchema = z.object({
  channel: z.string(),
  created_at: isoDateTime,
  destination: z.string(),
  endpoint_id: z.uuid().nullable(),
  failure_threshold: z.number().int(),
  id: z.uuid(),
  is_active: z.boolean(),
  window_minutes: z.number().int(),
});

/**
 * Outbound bodies bound with the contract's own numbers so an over-limit value
 * fails here instead of round-tripping for the same 422 — as a *contract*
 * error, not a field error: per-field copy is the form schema's job in
 * `features/alerts/schemas.ts`, which blocks these values before a request
 * exists. `AlertRuleCreate` is `additionalProperties: false` server-side, so
 * these object schemas are also the guard against a stray key travelling.
 */
export const alertRuleCreateSchema = z.object({
  channel: z.string().min(1).max(MAX_CHANNEL_LENGTH),
  destination: z.string().min(1).max(MAX_DESTINATION_LENGTH),
  endpoint_id: z.uuid().nullish(),
  failure_threshold: z.number().int().min(MIN_FAILURE_THRESHOLD).max(MAX_FAILURE_THRESHOLD),
  window_minutes: z.number().int().min(MIN_WINDOW_MINUTES).max(MAX_WINDOW_MINUTES),
});

/**
 * Every field optional — PATCH semantics — and `endpoint_id` deliberately
 * absent: the contract does not allow re-scoping a rule to another endpoint
 * (create-only), and `extra="forbid"` on the backend makes sending it a 422
 * rather than a silent ignore.
 */
export const alertRuleUpdateSchema = z.object({
  channel: z.string().min(1).max(MAX_CHANNEL_LENGTH).nullish(),
  destination: z.string().min(1).max(MAX_DESTINATION_LENGTH).nullish(),
  failure_threshold: z
    .number()
    .int()
    .min(MIN_FAILURE_THRESHOLD)
    .max(MAX_FAILURE_THRESHOLD)
    .nullish(),
  is_active: z.boolean().nullish(),
  window_minutes: z.number().int().min(MIN_WINDOW_MINUTES).max(MAX_WINDOW_MINUTES).nullish(),
});

/**
 * The send/cooldown ledger, newest first. `status` stays a plain string
 * (domain: "sent" | "failed") for the usual reason; `message_delivery_id` is
 * null for windowed alerts, which is currently all of them.
 */
export const alertNotificationResponseSchema = z.object({
  alert_rule_id: z.uuid(),
  id: z.uuid(),
  message_delivery_id: z.uuid().nullable(),
  sent_at: isoDateTime,
  status: z.string(),
});

type _AlertRuleMatchesContract = Expect<
  Matches<z.infer<typeof alertRuleResponseSchema>, AlertRuleDto>
>;
type _AlertNotificationMatchesContract = Expect<
  Matches<z.infer<typeof alertNotificationResponseSchema>, AlertNotificationDto>
>;

/**
 * One-directional for the request shapes — `.nullish()` infers `| undefined`
 * where the generator writes `?: X | null`, so mutual matching would fail on
 * exactly the fields that are correct.
 */
type _AlertRuleCreateAssignable = Expect<
  z.infer<typeof alertRuleCreateSchema> extends AlertRuleCreateDto ? true : false
>;
type _AlertRuleUpdateAssignable = Expect<
  z.infer<typeof alertRuleUpdateSchema> extends AlertRuleUpdateDto ? true : false
>;
