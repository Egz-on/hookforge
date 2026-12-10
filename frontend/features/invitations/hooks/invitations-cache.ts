"use client";

import type { QueryClient } from "@tanstack/react-query";
import { getWorkspaceVersion, assertWorkspaceVersion } from "@/lib/api/active-workspace";

import { getActiveWorkspace } from "@/lib/api/active-workspace";
import type { Invitation } from "@/lib/domain/types";

import { invitationKeys } from "../keys";

/**
 * The snapshot/write/restore trio for the invitations list — the same three
 * cache manoeuvres `endpoint-cache.ts` established, typed to `Invitation`.
 *
 * Only the revoke is optimistic today (sending is not — the server names the
 * id and the expiry, so there is nothing honest to insert), but the trio is a
 * module rather than three inline closures so a second optimistic mutation
 * cannot re-derive the dance slightly differently.
 *
 * The snapshot also records *whose* rows it holds, because the list key is
 * deliberately workspace-unscoped: a slow revoke started under workspace A can
 * meet its refusal after the user has switched to workspace B, and an
 * unguarded rollback would restore A's invitations into what is now B's cache
 * entry. The restore no-ops across a switch — by then the switch's own
 * invalidation has already replaced the rows, which *is* the correct rollback.
 */

/**
 * The rows, stamped with the workspace they belong to. `rows === undefined`
 * means the list was never fetched — a different fact from an empty list, and
 * it must be restored as `undefined` (removing the entry) so the next read
 * fetches rather than asserting there are no invitations.
 */
export interface InvitationListSnapshot {
  /** `getActiveWorkspace()` at snapshot time — the restore guard's whole input. */
  workspaceId: string | null;
  rows: readonly Invitation[] | undefined;
}

export async function snapshotInvitations(client: QueryClient): Promise<InvitationListSnapshot> {
  const version = getWorkspaceVersion();
  // Captured before the await, so the snapshot names the workspace the
  // mutation *started* under even if a switch lands during the cancellation.
  const workspaceId = getActiveWorkspace();

  // Cancelling first is the whole reason this is async: a list request already
  // in flight resolves *after* the optimistic write and would clobber it.
  await client.cancelQueries({ queryKey: invitationKeys.list() });
  assertWorkspaceVersion(version);

  return { workspaceId, rows: client.getQueryData<readonly Invitation[]>(invitationKeys.list()) };
}

export function writeInvitations(
  client: QueryClient,
  update: (current: readonly Invitation[]) => readonly Invitation[],
): void {
  client.setQueryData<readonly Invitation[]>(invitationKeys.list(), (current) =>
    // A mutation on a cold cache writes nothing rather than seeding a
    // fragmentary list; the invalidation that follows fetches the real one.
    current === undefined ? current : update(current),
  );
}

export function restoreInvitations(client: QueryClient, snapshot: InvitationListSnapshot): void {
  // The workspace-switch guard: a snapshot is only a rollback under the
  // workspace it was taken in. Anywhere else it is another workspace's rows.
  if (getActiveWorkspace() !== snapshot.workspaceId) return;

  client.setQueryData(invitationKeys.list(), snapshot.rows);
}
