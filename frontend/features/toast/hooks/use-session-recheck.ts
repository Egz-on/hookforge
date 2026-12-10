"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { SESSION_KEY_NAMESPACE } from "@/lib/domain/session";

/**
 * "Re-ask who I am" — the one invalidation behind every stale-role recovery.
 *
 * Refetching the `session` namespace re-runs `/me`, which re-derives the
 * selected workspace's role and therefore the whole capability set — every
 * gate in the console re-asks within one render of the answer landing. It is
 * deliberately *only* an invalidation: idempotent, deduplicated by the query
 * client, and cheap enough to call on suspicion.
 *
 * Callers, and why each one exists:
 *   - `useErrorToast`, on any forbidden mutation — the role changed under an
 *     open tab and the backend just said so;
 *   - the phase-6 read hooks, when a query settles forbidden — a *read* 403
 *     never passes through the toast funnel, and without this the sidebar
 *     would keep offering sections the server has started refusing;
 *   - the members mutations' success paths — self-demotion and self-removal
 *     are legal (an admin may edit their own row), and the identity that just
 *     changed is the caller's own;
 *   - the settings screens' denied branches — a *promotion* produces no
 *     request at all from a denied screen, so landing on one re-asks once.
 *
 * It lives in `features/toast` beside the 403 funnel that shares it — the one
 * slice whose hooks every other slice may import (the boundary rules' existing
 * cross-cutting port), which is exactly the property this hook needs.
 */
export function useSessionRecheck(): () => void {
  const queryClient = useQueryClient();

  return useCallback(() => {
    void queryClient.invalidateQueries({
      predicate: (query) => query.queryKey[0] === SESSION_KEY_NAMESPACE,
    });
  }, [queryClient]);
}
