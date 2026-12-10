"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback } from "react";

import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { useSessionRecheck } from "@/features/toast/hooks/use-session-recheck";
import { getActiveWorkspace } from "@/lib/api/active-workspace";
import { changeMemberRole } from "@/lib/api/members";
import type { WorkspaceRole } from "@/lib/domain/capability";
import { toMember } from "@/lib/domain/mappers";
import type { Member } from "@/lib/domain/types";

import { memberKeys } from "../keys";
import {
  restoreMembers,
  snapshotMembers,
  writeMembers,
  type MemberListSnapshot,
} from "./members-cache";

/**
 * A role change, optimistic and rolled back on refusal.
 *
 * The target travels with the *call* (`update(userId, role)`), not with the
 * hook — the `useUpdateAlertRule` shape, and for the same reason: the members
 * screen changes arbitrary rows from a list, and a hook per row would mean
 * hooks inside the presentational table. `pendingId` is the other half of that
 * decision: it is how the one row that asked shows the wait while its
 * neighbours stay quiet.
 *
 * There are no field errors to collect. The picker's options are the whole
 * legal input (`RoleSelect` never offers "owner"), so anything the server
 * refuses — the 409 owner guard, a 403 from a role that changed mid-session —
 * has no field to land on and surfaces as a toast. The 403 also self-heals the
 * session: `useErrorToast` refetches the identity namespace on any forbidden
 * answer, so every gate on the page re-asks within one interaction.
 *
 * `workspaceId` is a parameter, not a context read — the dependency rule keeps
 * another slice's provider out of these hooks; the screen supplies the
 * selection it already holds.
 */

export interface UseUpdateMemberRoleOptions {
  /** Called after the server has confirmed it. */
  onUpdated?(member: Member): void;
}

export interface UseUpdateMemberRoleResult {
  update(userId: string, role: WorkspaceRole): void;
  isPending: boolean;
  /** The member the in-flight change is about, so only that row shows the wait. */
  pendingId: string | null;
}

interface UpdateInput {
  userId: string;
  role: WorkspaceRole;
}

interface UpdateContext {
  snapshot: MemberListSnapshot;
}

export function useUpdateMemberRole(
  workspaceId: string,
  { onUpdated }: UseUpdateMemberRoleOptions = {},
): UseUpdateMemberRoleResult {
  const client = useQueryClient();
  const showError = useErrorToast();
  const recheckSession = useSessionRecheck();

  const mutation = useMutation(
    workspaceMutation({
      mutationFn: ({ userId, role }: UpdateInput) =>
        changeMemberRole(workspaceId, userId, { role }).then(toMember),

      async onMutate({ userId, role }): Promise<UpdateContext> {
        const snapshot = await snapshotMembers(client);

        writeMembers(client, (current) =>
          current.map((member) => (member.userId === userId ? { ...member, role } : member)),
        );

        return { snapshot };
      },

      onError(cause, _input, context) {
        // Rollback first: the toast is what the user reads, and the cache being
        // wrong for the length of a render is what they would remember.
        if (context) restoreMembers(client, context.snapshot);
        showError(cause, "Could not change the role");
      },

      onSuccess(member, { userId }) {
        // The confirmed row swaps in by id, then the list is invalidated anyway —
        // belt and suspenders, in case the server adjusted something the
        // optimistic write could not know. The direct write is guarded because
        // the list key is workspace-unscoped: a slow response landing after a
        // workspace switch would write this workspace's row into the *new*
        // workspace's cache entry. The invalidation needs no guard — a refetch
        // is scope-safe wherever it lands.
        if (workspaceId === getActiveWorkspace()) {
          writeMembers(client, (current) =>
            current.map((row) => (row.userId === userId ? member : row)),
          );
        }
        void client.invalidateQueries({ queryKey: memberKeys.list() });

        // Unconditionally, because the hook cannot know whose row this was
        // without threading the caller's identity through every call site — and
        // the recheck is an idempotent, cheap invalidation. When the row *was*
        // the caller's own (self-demotion is legal), this is what re-derives the
        // capability set instead of stranding them behind gates their role no
        // longer opens.
        recheckSession();

        onUpdated?.(member);
      },
    }),
  );

  const update = useCallback(
    (userId: string, role: WorkspaceRole) => mutation.mutate({ userId, role }),
    [mutation],
  );

  return {
    update,
    isPending: mutation.isPending,
    pendingId: mutation.isPending ? (mutation.variables?.userId ?? null) : null,
  };
}
