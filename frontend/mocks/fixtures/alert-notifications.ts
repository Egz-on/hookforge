import type { AlertNotificationDto } from "@/lib/api/dto";

import { ALERT_RULE_IDS } from "./alert-rules";

/**
 * The send/cooldown ledger. Read-only in the contract — the *engine* appends
 * to it, never a client — so unlike the rule store there are no mutators, and
 * "reset" exists only for symmetry with the other stores.
 *
 * Fifty-five rows, deliberately: the default page is 50, so the seeded ledger
 * is exactly big enough to prove the offset pagination turns a second page
 * without a test having to manufacture volume first. Generated rows are
 * deterministic (index-derived ids and minute-spaced timestamps, newest
 * first) — a ledger that shuffled between runs would make a pagination
 * assertion flaky by construction.
 */

const SEED_COUNT = 55;
const NEWEST_SENT_AT_MS = Date.parse("2026-07-21T09:00:00.000Z");

function notificationId(index: number): string {
  return `00000000-aaaa-4000-8000-${String(index).padStart(12, "0")}`;
}

export const alertNotificationFixtures: AlertNotificationDto[] = Array.from(
  { length: SEED_COUNT },
  (_, index) => ({
    id: notificationId(index),
    alert_rule_id: index % 3 === 0 ? ALERT_RULE_IDS.workspaceWide : ALERT_RULE_IDS.opsFailures,
    message_delivery_id: null,
    // A sprinkling of failed sends so the status pill has both words to wear.
    status: index % 7 === 0 ? "failed" : "sent",
    sent_at: new Date(NEWEST_SENT_AT_MS - index * 60_000).toISOString(),
  }),
);

let notifications: AlertNotificationDto[] = [...alertNotificationFixtures];

/** Newest first, the order the contract documents. */
export function listAlertNotificationRows(): AlertNotificationDto[] {
  return [...notifications];
}

export function resetAlertNotificationStore(): void {
  notifications = [...alertNotificationFixtures];
}
