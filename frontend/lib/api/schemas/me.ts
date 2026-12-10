import { z } from "zod";

import type { MeResponseDto, WorkspaceMembershipDto } from "../dto";

/**
 * `GET /api/v1/auth/me`, validated at the edge.
 *
 * The one endpoint in the contract that answers "who is this and what do they
 * belong to". Everything the console used to infer — the email from what the
 * user typed, the workspace from whichever id `RegisterResponse` happened to
 * mention — is a field here instead.
 *
 * In `lib/api` and not beside the delivery schemas in `lib/domain` for the same
 * reason the auth schemas are: `lib/api` may not import `lib/domain`, and this
 * shape is parsed on its way *into* the adapter. The mapping to a `Session` and
 * a `WorkspaceSummary` happens above it, in `features/auth`.
 */

/**
 * `role` is a plain string, matching the contract. The backend deliberately does
 * not narrow it in responses (`auth_schemas.py` says so: "adding a role can never
 * break a client's deserializer"), and an enum here would reintroduce exactly the
 * breakage the backend avoided — a new role would fail this parse and blank the
 * switcher rather than showing an unfamiliar label.
 *
 * The timestamps stay strings. They are display-only here, and `z.iso.datetime()`
 * would reject a perfectly valid instant the day the backend's serialiser changes
 * its offset format — a contract error raised over formatting, on a field nothing
 * computes with.
 */
export const workspaceMembershipSchema = z.object({
  workspace_id: z.uuid(),
  name: z.string(),
  role: z.string(),
  joined_at: z.string(),
});

/**
 * `workspaces` is not bounded below. An empty array is a real answer — a user's
 * last membership can be removed without deactivating the user — and rejecting
 * it as a contract failure would report a workspace problem as a broken API.
 */
export const meResponseSchema = z.object({
  user_id: z.uuid(),
  email: z.string(),
  is_active: z.boolean(),
  created_at: z.string(),
  last_login_at: z.string().nullable(),
  workspaces: z.array(workspaceMembershipSchema),
});

export type MeDto = z.infer<typeof meResponseSchema>;

/**
 * The same drift guard `schemas/auth.ts` carries, for the same reason: these
 * schemas are hand-written, so nothing but the compiler stops them diverging from
 * `npm run gen:api`'s output. Mutual assignability rather than one-directional,
 * because `A extends B` alone only catches a field being *added*.
 */
type Expect<T extends true> = T;
type Matches<A, B> = A extends B ? (B extends A ? true : false) : false;

type _MembershipMatchesContract = Expect<
  Matches<z.infer<typeof workspaceMembershipSchema>, WorkspaceMembershipDto>
>;
type _MeMatchesContract = Expect<Matches<MeDto, MeResponseDto>>;
