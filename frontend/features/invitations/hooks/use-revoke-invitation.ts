"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback } from "react";

import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { useToast } from "@/features/toast/hooks/use-toast";
import { revokeInvitation } from "@/lib/api/invitations";

import { invitationKeys } from "../keys";
import {
  restoreInvitations,
  snapshotInvitations,
  writeInvitations,
  type InvitationListSnapshot,
} from "./invitations-cache";

/**
 * Revoking an invitation, optimistically.
 *
 * A hard delete server-side — the row is gone, and a later accept of its
 * token answers 404, indistinguishable from a token that never existed. That
 * is why the optimistic removal is safe to show immediately: there is no
 * intermediate "revoking" state the backend could report, only the row and
 * then its absence.
 *
 * The confirm lives in the screen (an alert-dialog with a danger action);
 * this hook is the commit, and the target travels with the call so one
 * instance serves the whole table. `workspaceId` is a parameter for the
 * slice-wide reason: the route scopes by path, and the dependency rule keeps
 * another slice's provider out of these hooks.
 */

export interface UseRevokeInvitationOptions {
  /** Called once the server has confirmed it — the confirm dialog uses it to close. */
  onRevoked?(): void;
}

export interface UseRevokeInvitationResult {
  revoke(invitationId: string): void;
  isPending: boolean;
  /** The invitation the in-flight revoke is about, so only that row shows the wait. */
  pendingId: string | null;
}

interface RevokeContext {
  snapshot: InvitationListSnapshot;
}

export function useRevokeInvitation(
  workspaceId: string,
  { onRevoked }: UseRevokeInvitationOptions = {},
): UseRevokeInvitationResult {
  const client = useQueryClient();
  const toast = useToast();
  const showError = useErrorToast();

  const mutation = useMutation(
    workspaceMutation({
      mutationFn: (invitationId: string) => revokeInvitation(workspaceId, invitationId),

      async onMutate(invitationId): Promise<RevokeContext> {
        const snapshot = await snapshotInvitations(client);
        writeInvitations(client, (current) =>
          current.filter((invitation) => invitation.id !== invitationId),
        );
        return { snapshot };
      },

      onError(cause, _invitationId, context) {
        // Rollback first, then the sentence — a row reappearing with no
        // explanation is indistinguishable from a bug.
        if (context) restoreInvitations(client, context.snapshot);
        showError(cause, "Could not revoke the invitation");
      },

      onSuccess() {
        void client.invalidateQueries({ queryKey: invitationKeys.list() });

        toast({
          tone: "success",
          title: "Invitation revoked",
          description: "Its emailed link now answers as if it never existed.",
        });

        onRevoked?.();
      },
    }),
  );

  const revoke = useCallback((invitationId: string) => mutation.mutate(invitationId), [mutation]);

  return {
    revoke,
    isPending: mutation.isPending,
    pendingId: mutation.isPending ? (mutation.variables ?? null) : null,
  };
}
