"use client";

import type { QueryClient } from "@tanstack/react-query";
import { getWorkspaceVersion, assertWorkspaceVersion } from "@/lib/api/active-workspace";

import { normalizeError } from "@/lib/api/errors";
import type { AlertRule } from "@/lib/domain/types";

import { alertKeys } from "../keys";

/**
 * What the three alert-rule mutations share: the cache dance, and the one
 * refusal they all phrase the same way.
 *
 * The dance is the same as `features/endpoints/hooks/endpoint-cache.ts`, for
 * the same reason — cancel the in-flight list so a slower response cannot
 * overwrite the optimistic row, snapshot what was there, write the change — and
 * the rollback is only correct if the snapshot and the write are the same
 * shape. Sharing them is what stops three hooks from each getting one of the
 * three steps slightly wrong.
 */

/**
 * One mutation at a time over the one list. TanStack serialises mutations that
 * share a scope id, and these three MUST share one: each snapshots the whole
 * rules list and restores it wholesale on refusal, so two in flight at once
 * can interleave into a lie — M1 snapshots S0 and writes A'; M2 snapshots
 * {A', …}; M1's refusal restores S0; M2's refusal then restores M1's optimistic
 * write as if the server had accepted it. Serialising makes every snapshot a
 * true "before", and the error-path invalidation below is the belt on top.
 */
export const ALERT_RULES_MUTATION_SCOPE = { id: "alert-rules" } as const;

/**
 * `undefined` when the list has never been fetched — a real case (a mutation
 * fired from the ⌘K palette on a page that never rendered the list) and *not*
 * the same as an empty list. Restoring `undefined` removes the entry so the
 * next read fetches; restoring `[]` would assert there are no rules.
 */
export type AlertRuleListSnapshot = readonly AlertRule[] | undefined;

export async function snapshotAlertRules(client: QueryClient): Promise<AlertRuleListSnapshot> {
  const version = getWorkspaceVersion();
  // Cancelling first is the whole reason this is async: a list request already
  // in flight resolves *after* the optimistic write and would clobber it with
  // the pre-mutation rows.
  await client.cancelQueries({ queryKey: alertKeys.rules() });
  assertWorkspaceVersion(version);

  return client.getQueryData<readonly AlertRule[]>(alertKeys.rules());
}

export function writeAlertRules(
  client: QueryClient,
  update: (current: readonly AlertRule[]) => readonly AlertRule[],
): void {
  client.setQueryData<readonly AlertRule[]>(alertKeys.rules(), (current) =>
    // A mutation on a cold cache writes nothing rather than seeding a
    // single-item list: an optimistic row presented as the whole list would be
    // a claim this app cannot make, and the invalidation that follows fetches
    // the real one anyway.
    current === undefined ? current : update(current),
  );
}

export function restoreAlertRules(client: QueryClient, snapshot: AlertRuleListSnapshot): void {
  client.setQueryData(alertKeys.rules(), snapshot);
  // The snapshot is this tab's memory, not the server's answer — after any
  // refusal, refetch the authoritative list so a restore can never leave a
  // stale picture standing (the scope above makes interleaving impossible;
  // this covers every other way a snapshot could have aged).
  void client.invalidateQueries({ queryKey: alertKeys.rules() });
}

/**
 * The toast title a refused alert mutation wears.
 *
 * Alert-rule writes are admin-gated server-side — a member below admin gets a
 * 403 whichever mutation they try — and "forbidden" is a *role* fact, not an
 * action fact, so all three mutations say the same sentence about it. It lives
 * here beside the cache trio because it is the fourth thing they share; a copy
 * per hook is how the three sentences would drift within a phase.
 */
export function alertMutationErrorTitle(cause: unknown, fallback: string): string {
  return normalizeError(cause).kind === "forbidden"
    ? "Only workspace admins can manage alert rules"
    : fallback;
}
