"use client";

import type { QueryClient } from "@tanstack/react-query";
import { getWorkspaceVersion, assertWorkspaceVersion } from "@/lib/api/active-workspace";

import { getActiveWorkspace } from "@/lib/api/active-workspace";
import type { ApiKeySummary } from "@/lib/domain/types";

import { apiKeyKeys } from "../keys";

/**
 * The optimistic-mutation plumbing for the API-key list, shared by the
 * mutations so snapshot, write and restore cannot drift apart.
 *
 * The type in play is `ApiKeySummary` and only `ApiKeySummary` — the list item
 * that carries no secret. `ApiKeySecret` has no spelling here on purpose:
 * typing these helpers to the summary is what makes "write a raw key into the
 * cache" a compile error rather than a code-review catch.
 *
 * Two subtleties are load-bearing, both inherited from `endpoint-cache.ts`:
 * an `undefined` `rows` means "never fetched" and must be restored as
 * `undefined` (which removes the entry) rather than `[]` (which would assert
 * an empty workspace nobody observed); and `writeApiKeys` on a cold cache
 * writes nothing at all, because inventing a one-item list would show a table
 * the server never sent.
 *
 * The snapshot also records *whose* rows it holds, because the list key is
 * deliberately workspace-unscoped: a slow revoke started under workspace A can
 * meet its refusal after the user has switched to workspace B, and an
 * unguarded rollback would restore A's keys into what is now B's cache entry.
 * The restore no-ops across a switch — by then the switch's own invalidation
 * has already replaced the rows, which *is* the correct rollback.
 */

export interface ApiKeyListSnapshot {
  /** `getActiveWorkspace()` at snapshot time — the restore guard's whole input. */
  workspaceId: string | null;
  rows: readonly ApiKeySummary[] | undefined;
}

export async function snapshotApiKeys(client: QueryClient): Promise<ApiKeyListSnapshot> {
  const version = getWorkspaceVersion();
  // Captured before the await, so the snapshot names the workspace the
  // mutation *started* under even if a switch lands during the cancellation.
  const workspaceId = getActiveWorkspace();

  // Cancel first: a refetch already in flight would land *after* the optimistic
  // write and overwrite it with the pre-mutation truth.
  await client.cancelQueries({ queryKey: apiKeyKeys.list() });
  assertWorkspaceVersion(version);
  return { workspaceId, rows: client.getQueryData<readonly ApiKeySummary[]>(apiKeyKeys.list()) };
}

export function writeApiKeys(
  client: QueryClient,
  update: (current: readonly ApiKeySummary[]) => readonly ApiKeySummary[],
): void {
  client.setQueryData<readonly ApiKeySummary[]>(apiKeyKeys.list(), (current) =>
    current === undefined ? current : update(current),
  );
}

export function restoreApiKeys(client: QueryClient, snapshot: ApiKeyListSnapshot): void {
  // The workspace-switch guard: a snapshot is only a rollback under the
  // workspace it was taken in. Anywhere else it is another workspace's rows.
  if (getActiveWorkspace() !== snapshot.workspaceId) return;

  client.setQueryData(apiKeyKeys.list(), snapshot.rows);
}
