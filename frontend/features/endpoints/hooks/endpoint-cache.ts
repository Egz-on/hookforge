"use client";

import type { QueryClient } from "@tanstack/react-query";
import { getWorkspaceVersion, assertWorkspaceVersion } from "@/lib/api/active-workspace";

import type { Endpoint } from "@/lib/domain/types";

import { endpointKeys } from "../keys";

/**
 * The three cache manoeuvres the endpoint mutations share.
 *
 * Every optimistic mutation in this slice performs the same dance — cancel the
 * in-flight list so a slower response cannot overwrite the optimistic row,
 * snapshot what was there, write the change — and the rollback is only correct
 * if the snapshot and the write are the same shape. Sharing them is what stops
 * three hooks from each getting one of the three steps slightly wrong.
 */

/**
 * A snapshot is `undefined` when the list has never been fetched, which is a
 * real case (a mutation fired from the command palette on a page that never
 * rendered the list) and *not* the same as an empty list. Restoring `undefined`
 * removes the entry so the next read fetches; restoring `[]` would assert there
 * are no endpoints.
 */
export type EndpointListSnapshot = readonly Endpoint[] | undefined;

export async function snapshotEndpoints(client: QueryClient): Promise<EndpointListSnapshot> {
  const version = getWorkspaceVersion();
  // Cancelling first is the whole reason this is async. A list request already in
  // flight resolves *after* the optimistic write and would clobber it with the
  // pre-mutation rows — the classic optimistic-update flicker, where the new row
  // appears and then vanishes for a second before the invalidation brings it back.
  await client.cancelQueries({ queryKey: endpointKeys.list() });
  assertWorkspaceVersion(version);

  return client.getQueryData<readonly Endpoint[]>(endpointKeys.list());
}

export function writeEndpoints(
  client: QueryClient,
  update: (current: readonly Endpoint[]) => readonly Endpoint[],
): void {
  client.setQueryData<readonly Endpoint[]>(endpointKeys.list(), (current) =>
    // A mutation on a cold cache writes nothing rather than seeding a
    // single-item list: an optimistic row presented as the whole list would be a
    // claim this app cannot make, and the invalidation that follows fetches the
    // real one anyway.
    current === undefined ? current : update(current),
  );
}

export function restoreEndpoints(client: QueryClient, snapshot: EndpointListSnapshot): void {
  client.setQueryData(endpointKeys.list(), snapshot);
}
