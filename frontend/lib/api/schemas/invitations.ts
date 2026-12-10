import { z } from "zod";

import { MAX_INVITE_EMAIL_LENGTH } from "@/lib/contract-limits";

import type {
  InvitationAcceptDto,
  InvitationAcceptedDto,
  InvitationCreateDto,
  InvitationCreatedDto,
  InvitationDto,
} from "../dto";

import { isoDateTime, type Expect, type Matches } from "./parse";

/**
 * The invitation lifecycle, validated at the edge — and the one resource in
 * this directory with a *public* route. `POST /invitations/accept` carries its
 * whole credential in the body: the token is the proof, there is no bearer, and
 * nothing here may ever log or echo it.
 *
 * There is deliberately no `status` on the list item and no schema pretending
 * otherwise: the backend has no status column (revoke is a hard delete), so
 * "expired" is a fact the UI computes from `expires_at` against its own clock,
 * and expired rows keep appearing in the list until someone revokes them.
 */

/** A pending invitation as the admin's list sees it. */
export const invitationResponseSchema = z.object({
  created_at: isoDateTime,
  email: z.string(),
  expires_at: isoDateTime,
  id: z.uuid(),
  role: z.string(),
  workspace_id: z.uuid(),
});

/**
 * The 201 body — deliberately WITHOUT the raw token. The invitee receives it by
 * email; the console only ever holds the reference, so there is no secret to
 * strip here and nothing for a reveal dialog to show. A backend that ever
 * started echoing the token would have it dropped at this line, the same
 * strip-not-passthrough guarantee the endpoint secret relies on.
 */
export const invitationCreatedResponseSchema = z.object({
  email: z.string(),
  expires_at: isoDateTime,
  invitation_id: z.uuid(),
  role: z.string(),
});

/**
 * The create body. `z.email()` where the response keeps a plain string, and
 * that asymmetry is deliberate: the contract declares `format: email` on the
 * request, so anything else is a guaranteed 422 — while an address the backend
 * already accepted must never blank the list on a read. `owner` stays in the
 * enum for the reason `roleChangeSchema` gives: the contract admits it and the
 * backend refuses it with a 409, so the narrowing belongs to the role picker.
 */
export const invitationCreateSchema = z.object({
  email: z.email().max(MAX_INVITE_EMAIL_LENGTH),
  role: z.enum(["owner", "admin", "member", "viewer"]),
});

/**
 * The accept body. `password` is nullish because the backend only *needs* one
 * to mint a brand-new account — for an existing user it is ignored entirely,
 * unverified — and the client cannot know in advance which case applies. The
 * 422 `WeakPasswordError` is the signal that a password was actually required.
 */
export const invitationAcceptSchema = z.object({
  token: z.string().min(1),
  password: z.string().nullish(),
});

/**
 * The accept answer: an id triple and *no tokens*. Accepting does not sign the
 * invitee in — the flow lands on the login page next, and `workspace_id` is
 * what the session then selects.
 */
export const invitationAcceptedResponseSchema = z.object({
  role: z.string(),
  user_id: z.uuid(),
  workspace_id: z.uuid(),
});

type _InvitationMatchesContract = Expect<
  Matches<z.infer<typeof invitationResponseSchema>, InvitationDto>
>;
type _InvitationCreatedMatchesContract = Expect<
  Matches<z.infer<typeof invitationCreatedResponseSchema>, InvitationCreatedDto>
>;
type _InvitationAcceptedMatchesContract = Expect<
  Matches<z.infer<typeof invitationAcceptedResponseSchema>, InvitationAcceptedDto>
>;
/**
 * One-directional for the request shapes — `.nullish()` infers `| undefined`
 * where the generator writes `?: X | null`, so mutual matching would fail on
 * exactly the fields that are correct. The email guard also leans on this
 * direction: `z.email()` infers plain `string`, which is assignable *to* the
 * DTO's `string` even though the runtime check is stricter.
 */
type _InvitationCreateSatisfiesContract = Expect<
  z.infer<typeof invitationCreateSchema> extends InvitationCreateDto ? true : false
>;
type _InvitationAcceptSatisfiesContract = Expect<
  z.infer<typeof invitationAcceptSchema> extends InvitationAcceptDto ? true : false
>;
