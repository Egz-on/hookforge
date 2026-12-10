"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback, useState } from "react";

import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { useToast } from "@/features/toast/hooks/use-toast";
import type { InvitationCreatedDto } from "@/lib/api/dto";
import { fieldErrorsOf } from "@/lib/api/errors";
import { createInvitation } from "@/lib/api/invitations";
import { roleFromString } from "@/lib/domain/capability";
import type { Invitation } from "@/lib/domain/types";

import { invitationKeys } from "../keys";
import type { InviteFormValues } from "../schemas";

/**
 * Sending an invitation — deliberately NOT optimistic.
 *
 * The server names the id and the expiry (created-at plus 72 hours, *its*
 * clock), so an optimistic row would be two guesses wearing a real row's
 * clothes — and unlike an endpoint URL, nothing about the row is what the
 * user typed. The list refetch after the 201 is the honest path, and it is
 * one round-trip behind a dialog that just closed.
 *
 * The 201 carries the invitation *reference*, never the token — the invitee
 * receives that by email, so there is nothing here to reveal or forget to
 * redact. One residual hazard, recorded at the API layer too: the backend
 * sends the email before its transaction commits, so retrying a 500 is a
 * second email, not a repair. Mutations do not retry in this app, which is
 * that decision already made. A mail server that is down or unconfigured is
 * not that case: the backend answers 503 `EmailDeliveryError`, nothing was
 * created or sent, and its sentence reaches the toast (see `lib/api/errors`).
 */

export interface UseSendInvitationOptions {
  /** Called after the server has confirmed it — the dialog uses it to close. */
  onSent?(invitation: Invitation): void;
}

export interface UseSendInvitationResult {
  send(values: InviteFormValues): void;
  isPending: boolean;
  /** `email` / `role`, already camel-cased by `lib/api/errors`. */
  fieldErrors: Record<string, string>;
  /** Clears the field errors — the form calls it when the user edits. */
  clearErrors(): void;
}

/**
 * The 201 body as a view-model. `InvitationResponse` carries no
 * `workspace_id` (the caller named it in the path) and no `created_at`, so
 * the hook supplies the workspace it asked for and the local clock — the one
 * field that can be milliseconds off, on a reference whose authoritative row
 * arrives with the list refetch anyway.
 */
function toSentInvitation(dto: InvitationCreatedDto, workspaceId: string): Invitation {
  return {
    id: dto.invitation_id,
    workspaceId,
    email: dto.email,
    role: roleFromString(dto.role),
    expiresAt: new Date(dto.expires_at),
    createdAt: new Date(),
  };
}

export function useSendInvitation(
  workspaceId: string,
  { onSent }: UseSendInvitationOptions = {},
): UseSendInvitationResult {
  const client = useQueryClient();
  const toast = useToast();
  const showError = useErrorToast();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const mutation = useMutation(
    workspaceMutation({
      mutationFn: (values: InviteFormValues) =>
        createInvitation(workspaceId, { email: values.email, role: values.role }).then((dto) =>
          toSentInvitation(dto, workspaceId),
        ),

      onMutate() {
        setFieldErrors({});
      },

      onError(cause) {
        const fields = fieldErrorsOf(cause);
        setFieldErrors(fields);

        // A 422 is already on the field it is about; a banner repeating it would
        // be the same sentence twice. Anything else — the owner-role 409, a 403
        // from a role that changed mid-session — has no field and must be said
        // out loud. (The 403 also self-heals the session via the toast hook.)
        if (Object.keys(fields).length === 0) showError(cause, "Could not send the invitation");
      },

      onSuccess(invitation) {
        void client.invalidateQueries({ queryKey: invitationKeys.list() });

        toast({
          tone: "success",
          title: "Invitation sent",
          description: `${invitation.email} has 72 hours to accept.`,
        });

        onSent?.(invitation);
      },
    }),
  );

  const send = useCallback((values: InviteFormValues) => mutation.mutate(values), [mutation]);
  const clearErrors = useCallback(() => setFieldErrors({}), []);

  return { send, isPending: mutation.isPending, fieldErrors, clearErrors };
}
