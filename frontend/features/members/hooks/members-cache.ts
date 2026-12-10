"use client";

import type { QueryClient } from "@tanstack/react-query";
import { getWorkspaceVersion, assertWorkspaceVersion } from "@/lib/api/active-workspace";

import { getActiveWorkspace } from "@/lib/api/active-workspace";
import type { Member } from "@/lib/domain/types";

import { memberKeys } from "../keys";

/**
 * The three cache manoeuvres the member mutations share.
 *
 * A role change and a removal perform the same dance — cancel the in-flight
 * list so a slower response cannot overwrite the optimistic row, snapshot what
 * was there, write the change — and the rollback is only correct if the
 * snapshot and the write are the same shape. Sharing them is what stops two
 * hooks from each getting one of the three steps slightly wrong.
 *
 * The snapshot also records *whose* rows it holds, because the list key is
 * deliberately workspace-unscoped: a slow mutation started under workspace A
 * can meet its refusal after the user has switched to workspace B, and an
 * unguarded rollback would restore A's roster into what is now B's cache
 * entry. The restore no-ops across a switch — by then the switch's own
 * invalidation has already replaced the rows, which *is* the correct rollback.
 */

/**
 * The rows, stamped with the workspace they belong to. `rows` is `undefined`
 * when the list has never been fetched, which is a real case and *not* the
 * same as an empty list. Restoring `undefined` removes the entry so the next
 * read fetches; restoring `[]` would assert the workspace has no members — a
 * state the backend cannot even produce, since the owner is irremovable.
 */
export interface MemberListSnapshot {
  /** `getActiveWorkspace()` at snapshot time — the restore guard's whole input. */
  workspaceId: string | null;
  rows: readonly Member[] | undefined;
}

export async function snapshotMembers(client: QueryClient): Promise<MemberListSnapshot> {
  const version = getWorkspaceVersion();
  // Captured before the await, so the snapshot names the workspace the
  // mutation *started* under even if a switch lands during the cancellation.
  const workspaceId = getActiveWorkspace();

  // Cancelling first is the whole reason this is async. A list request already
  // in flight resolves *after* the optimistic write and would clobber it with
  // the pre-mutation rows — the classic optimistic-update flicker.
  await client.cancelQueries({ queryKey: memberKeys.list() });
  assertWorkspaceVersion(version);

  return { workspaceId, rows: client.getQueryData<readonly Member[]>(memberKeys.list()) };
}

export function writeMembers(
  client: QueryClient,
  update: (current: readonly Member[]) => readonly Member[],
): void {
  client.setQueryData<readonly Member[]>(memberKeys.list(), (current) =>
    // A mutation on a cold cache writes nothing rather than seeding a
    // fragmentary roster: an optimistic row presented as the whole list would
    // be a claim this app cannot make, and the invalidation that follows
    // fetches the real one anyway.
    current === undefined ? current : update(current),
  );
}

export function restoreMembers(client: QueryClient, snapshot: MemberListSnapshot): void {
  // The workspace-switch guard: a snapshot is only a rollback under the
  // workspace it was taken in. Anywhere else it is another workspace's roster.
  if (getActiveWorkspace() !== snapshot.workspaceId) return;

  client.setQueryData(memberKeys.list(), snapshot.rows);
}
