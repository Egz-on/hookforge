"use client";

import type { ReactNode } from "react";

import { useSession } from "@/features/auth/providers/session-provider";
import { useCurrentWorkspace } from "@/features/auth/providers/workspace-provider";
import { RealtimeFeedProvider } from "@/features/realtime/providers/realtime-provider";

/**
 * The gate between the session and the socket.
 *
 * It lives in `app/(app)/` and not in the realtime slice for the same reason
 * `ShellRoot` does: it reads *two other features'* contexts (session and
 * workspace), and a feature may not import another feature's providers — the
 * app layer is the only one the dependency rule lets compose across slices.
 * The slice's `RealtimeFeedProvider` stays ignorant of auth entirely; this
 * component's whole job is deciding whether it should exist and for which
 * workspace.
 *
 * No feed without both facts: an anonymous visitor has no token to hand the
 * handshake, and a member of no workspace has no stream to scope. The gate
 * expresses that as a `null` workspace on an ALWAYS-MOUNTED provider, never as
 * a structural swap. An earlier version rendered the children *directly* when
 * signed out and wrapped them once identity resolved — and the flip remounted
 * the entire subtree at this position, which is invisible on a fast boot and
 * catastrophic on a slow one: identity resolving a few seconds late (a loaded
 * machine, a cold cache) tore down whatever the user had already opened — an
 * e2e probe caught it unmounting the app shell with a half-filled dialog in
 * it. The tree's shape must not depend on when a query settles; only the
 * *prop* may change.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const { workspaceId } = useCurrentWorkspace();

  return (
    <RealtimeFeedProvider workspaceId={status === "authenticated" ? workspaceId : null}>
      {children}
    </RealtimeFeedProvider>
  );
}
