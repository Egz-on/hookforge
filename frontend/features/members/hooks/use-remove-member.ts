"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback } from "react";

import { invitationKeys } from "@/features/invitations/keys";
import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { useSessionRecheck } from "@/features/toast/hooks/use-session-recheck";
import { useToast } from "@/features/toast/hooks/use-toast";
import { removeMember } from "@/lib/api/members";

import { memberKeys } from "../keys";
import {
  restoreMembers,
  snapshotMembers,
  writeMembers,
  type MemberListSnapshot,
} from "./members-cache";

/**
 * Removing a member, optimistically.
 *
 * The optimism is worth more here than anywhere else in the slice: a row that
 * lingers after a confirmed removal reads as a failed removal, and the admin
 * presses the button again. The confirm lives in the screen — this hook is the
 * commit, and the target travels with the call so one instance serves the
 * whole table.
 *
 * The success path invalidates the *invitations* list too, and that is the
 * backend's doing rather than tidiness: removal cascades onto the removed
 * user's pending invitations (a still-valid emailed link must not let them
 * walk back in), so an invitations table on the same screen has rows to lose.
 * The key is imported from the invitations slice's factory — key factories are
 * the one thing a slice may legitimately read from another, precisely so this
 * invalidation cannot drift from the key it targets.
 *
 * There is deliberately no self-guard: the backend lets an admin remove
 * themselves, and the screen's confirm owns saying so out loud.
 */

export interface UseRemoveMemberOptions {
  /** Called once the server has confirmed it — the confirm dialog uses it to close. */
  onRemoved?(): void;
}

export interface UseRemoveMemberResult {
  remove(userId: string): void;
  isPending: boolean;
  /** The member the in-flight removal is about, so only that row shows the wait. */
  pendingId: string | null;
}

interface RemoveContext {
  snapshot: MemberListSnapshot;
}

export function useRemoveMember(
  workspaceId: string,
  { onRemoved }: UseRemoveMemberOptions = {},
): UseRemoveMemberResult {
  const client = useQueryClient();
  const toast = useToast();
  const showError = useErrorToast();
  const recheckSession = useSessionRecheck();

  const mutation = useMutation(
    workspaceMutation({
      mutationFn: (userId: string) => removeMember(workspaceId, userId),

      async onMutate(userId): Promise<RemoveContext> {
        const snapshot = await snapshotMembers(client);
        writeMembers(client, (current) => current.filter((member) => member.userId !== userId));
        return { snapshot };
      },

      onError(cause, _userId, context) {
        if (context) restoreMembers(client, context.snapshot);
        showError(cause, "Could not remove the member");
      },

      onSuccess() {
        void client.invalidateQueries({ queryKey: memberKeys.list() });
        // The cascade: their pending invitations died with the membership.
        void client.invalidateQueries({ queryKey: invitationKeys.list() });

        // Unconditionally, because the hook cannot know whose row this was
        // without threading the caller's identity through every call site — and
        // the recheck is an idempotent, cheap invalidation. When the row *was*
        // the caller's own (self-removal is legal, and the confirm says so),
        // this is what re-derives the session instead of stranding them on a
        // console for a workspace they just left.
        recheckSession();

        toast({
          tone: "success",
          title: "Member removed",
          description:
            "Their access is gone, and their pending invitations were revoked with them.",
        });

        onRemoved?.();
      },
    }),
  );

  const remove = useCallback((userId: string) => mutation.mutate(userId), [mutation]);

  return {
    remove,
    isPending: mutation.isPending,
    pendingId: mutation.isPending ? (mutation.variables ?? null) : null,
  };
}
