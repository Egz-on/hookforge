"use client";

import { useMutation } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import { normalizeError } from "@/lib/api/errors";
import { acceptInvitation } from "@/lib/api/invitations";
import { roleFromString, type WorkspaceRole } from "@/lib/domain/capability";

/**
 * The accept mutation — the one network call a person with no session can make
 * from this app, and the one whose input is itself a credential.
 *
 * That second fact shapes everything here. The token arrives with `accept()`
 * and leaves in the request body; it is never a query key, never `setQueryData`,
 * never logged, never handed back out — a plain `useMutation` with no
 * `mutationKey`, because a key would write the token into devtools and the
 * mutation cache's addressable namespace for no caller's benefit.
 *
 * There is deliberately no toast. The invite route mounts no `ToastProvider`
 * (an invitee has no console around them to host one), so every failure is
 * handed to the screen as a *view-model* instead: a `failure` object whose
 * `kind` the screen can branch into whole card states, with the sentence
 * already chosen. The branching is subtler than `AppError.kind` alone can
 * carry — 404 and 410 both normalize to `not_found`, and only the backend's
 * exception-class `code` says whether the link is dead (`InvitationNotFoundError`,
 * which is also what a revoked row answers) or merely late
 * (`InvitationExpiredError`). This hook is the one place that distinction is
 * made, so the screen never meets a status code or an error class.
 */

export interface AcceptInvitationInput {
  token: string;
  /** Existing users must prove their current password; new users choose one. */
  password: string | null;
}

/** The accepted DTO, mapped: the id pair plus the role the membership actually holds. */
export interface AcceptedInvitation {
  workspaceId: string;
  userId: string;
  /**
   * The *current* role for a double accept — the backend never downgrades an
   * existing membership — so this may legitimately differ from the invite.
   */
  role: WorkspaceRole;
}

export interface UseAcceptInvitationOptions {
  /**
   * Required, not optional: the 200 mints no session, so this callback is the
   * only place the flow learns it succeeded — a caller that forgot it would
   * leave the invitee staring at a form that quietly worked.
   */
  onAccepted(result: AcceptedInvitation): void;
}

export type AcceptFailureKind =
  "invalid" | "expired" | "passwordRequired" | "rateLimited" | "other";

/**
 * What the screen renders instead of an error object. `kind` picks the card
 * state; `message` is a complete sentence safe to show; `fieldError` is only
 * ever present for `passwordRequired` and belongs on the password field.
 */
export interface AcceptFailure {
  kind: AcceptFailureKind;
  message: string;
  fieldError?: string;
}

export interface UseAcceptInvitationResult {
  accept(input: AcceptInvitationInput): void;
  isPending: boolean;
  /** `null` until an attempt fails; cleared automatically by the next attempt. */
  failure: AcceptFailure | null;
}

/**
 * The status-and-code table, in prose order: dead link, late link, missing
 * password, throttle, everything else. `not_found` covers both 404 and 410
 * (see `KIND_BY_STATUS` in `lib/api/errors.ts`), so the exception-class code is
 * the discriminator — and an unrecognised code under `not_found` reads as
 * "invalid", because a link that answers 404 for a reason we cannot name is
 * still a link the invitee cannot use.
 */
function toFailure(cause: unknown): AcceptFailure {
  const error = normalizeError(cause);

  if (error.kind === "not_found") {
    return error.code === "InvitationExpiredError"
      ? { kind: "expired", message: "This invitation has expired. Ask for a new one." }
      : { kind: "invalid", message: "This invitation link isn't valid. It may have been revoked." };
  }

  if (error.kind === "auth") {
    const message = "Enter the current password for the invited account.";
    return { kind: "passwordRequired", message, fieldError: message };
  }

  // The backend's own sentence goes on the field: it names the actual rule
  // broken ("required", "at least 8 characters", "at most 128"), which is
  // strictly better copy than anything this file could restate.
  if (error.kind === "validation" && error.code === "WeakPasswordError") {
    return { kind: "passwordRequired", message: error.detail, fieldError: error.detail };
  }

  if (error.kind === "rate_limit") {
    const wait =
      error.retryAfterMs === null
        ? "a moment"
        : `${Math.max(1, Math.ceil(error.retryAfterMs / 1000))} seconds`;
    return { kind: "rateLimited", message: `Too many attempts. Wait ${wait} and try again.` };
  }

  return { kind: "other", message: error.detail };
}

export function useAcceptInvitation({
  onAccepted,
}: UseAcceptInvitationOptions): UseAcceptInvitationResult {
  const mutation = useMutation({
    mutationFn: async (input: AcceptInvitationInput) => {
      const dto = await acceptInvitation({ token: input.token, password: input.password });
      // Mapped here rather than in `onSuccess`, so nothing downstream ever
      // holds the wire shape — and `roleFromString` floors an unknown role to
      // `viewer` instead of letting a new backend rank crash the flow.
      return {
        workspaceId: dto.workspace_id,
        userId: dto.user_id,
        role: roleFromString(dto.role),
      } satisfies AcceptedInvitation;
    },
    onSuccess: (accepted) => onAccepted(accepted),
  });

  // Memoised on the raw error: `normalizeError` is total but not free, and a
  // fresh `failure` object every render would restart any effect watching it.
  const failure = useMemo(
    () => (mutation.error === null ? null : toFailure(mutation.error)),
    [mutation.error],
  );

  const accept = useCallback((input: AcceptInvitationInput) => mutation.mutate(input), [mutation]);

  return { accept, isPending: mutation.isPending, failure };
}
