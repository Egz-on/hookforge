import { z } from "zod";

import type { MemberDto, RoleChangeDto } from "../dto";

import { isoDateTime, type Expect, type Matches } from "./parse";

/**
 * `/api/v1/workspaces/{workspace_id}/members`, validated at the edge.
 *
 * The asymmetry between the two schemas below is the contract's own: responses
 * keep `role` a plain string so a role the backend grows later cannot blank a
 * deployed member list, while the request narrows to the enum because an
 * outbound role outside the set is a guaranteed 422 — catching it here costs no
 * round-trip. `lib/domain/capability.roleFromString` is where the loose string
 * becomes a `WorkspaceRole`, flooring anything unknown to `viewer`.
 */

/**
 * A membership row. No email — `MemberResponse` deliberately carries only ids,
 * so a members table that wants a name has nothing to join it against yet; the
 * UI renders the `user_id` it was given rather than inventing a field the
 * contract does not have.
 */
export const memberResponseSchema = z.object({
  created_at: isoDateTime,
  role: z.string(),
  user_id: z.uuid(),
  workspace_id: z.uuid(),
});

/**
 * The PATCH body. `owner` is in the enum because it is in the contract's
 * `Role` — the backend answers the attempt with a 409 (`CannotRemoveOwnerError`:
 * ownership transfer does not exist), which is a *domain* refusal, not a shape
 * error. Mirroring the contract rather than the domain is the same stance every
 * schema here takes; the role picker narrows to `ASSIGNABLE_ROLES` one layer up,
 * where the restriction is copy rather than a 422.
 */
export const roleChangeSchema = z.object({
  role: z.enum(["owner", "admin", "member", "viewer"]),
});

type _MemberMatchesContract = Expect<Matches<z.infer<typeof memberResponseSchema>, MemberDto>>;
/**
 * One-directional for the request shape, matching the convention in
 * `schemas/alerts.ts` — and here it also keeps the guard honest about what it
 * asserts: that this app never builds a body the contract rejects, which is
 * exactly assignability *to* the DTO.
 */
type _RoleChangeSatisfiesContract = Expect<
  z.infer<typeof roleChangeSchema> extends RoleChangeDto ? true : false
>;
