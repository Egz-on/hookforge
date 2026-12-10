import { z } from "zod";

import { MAX_INVITE_EMAIL_LENGTH } from "@/lib/contract-limits";
import { ASSIGNABLE_ROLES, type WorkspaceRole } from "@/lib/domain/capability";

/**
 * What the invite form accepts, and the sentences it says when it doesn't.
 *
 * Form-audience Zod, per the house split: the wire schemas in
 * `lib/api/schemas/invitations.ts` mirror the contract and their messages are
 * never read by a human; every message here is copy, shown under an input.
 * The backend re-checks all of it, and when it disagrees its 422 still lands
 * on the right field through `lib/api/errors.ts`.
 *
 * There is deliberately no duplicate-email rule and no "already a member"
 * rule: the backend has neither — two invites for one address are two rows,
 * and inviting an existing member succeeds (their accept later no-ops). A
 * client rule the server does not hold would refuse invitations that work.
 */

export interface InviteFormValues {
  email: string;
  /**
   * `owner` is unrepresentable, not merely unvalidated: the backend answers
   * 409 to any attempt to grant it, so the form's type refuses to spell it.
   */
  role: Exclude<WorkspaceRole, "owner">;
}

/**
 * `z.email`, not a hand-rolled regex — and one message for both "empty" and
 * "not an address", because the fix is the same sentence either way. The
 * length ceiling is the contract's (RFC 5321's 320), imported rather than
 * retyped so the copy cannot drift from the rule it describes.
 */
const emailField = z
  .email("Enter the email address to invite.")
  .max(MAX_INVITE_EMAIL_LENGTH, `Use at most ${MAX_INVITE_EMAIL_LENGTH} characters.`);

/**
 * The enum is built from `ASSIGNABLE_ROLES`, so a role the capability map
 * gains later appears here with no edit — and `owner` can never appear,
 * because the source list exists to exclude it.
 */
const roleField = z.enum(ASSIGNABLE_ROLES, "Choose the role the invitee starts with.");

export const inviteFormSchema: z.ZodType<InviteFormValues> = z.object({
  email: emailField,
  role: roleField,
});
