import { z } from "zod";

import type {
  LoginRequestDto,
  RefreshRequestDto,
  RegisterRequestDto,
  RegisterResponseDto,
  TokenResponseDto,
} from "../dto";

/**
 * Edge validation for the auth exchange — the Pydantic analog on this side of
 * the wire.
 *
 * These live in `lib/api` rather than beside the delivery schemas in
 * `lib/domain`, and the dependency rule is what decides it: the BFF route
 * handlers parse a `TokenResponse` *inside* the adapter and never hand one
 * upward (the refresh token must not leave the server), and `lib/api` may not
 * import `lib/domain`. A delivery DTO is parsed on its way to a view-model; a
 * token DTO is parsed on its way to a cookie.
 */

export const loginRequestSchema = z.object({
  email: z.string(),
  password: z.string(),
});

export const registerRequestSchema = z.object({
  email: z.string(),
  password: z.string(),
  workspace_name: z.string(),
});

export const refreshRequestSchema = z.object({
  refresh_token: z.string(),
});

export const registerResponseSchema = z.object({
  user_id: z.uuid(),
  workspace_id: z.uuid(),
});

/**
 * `token_type` carries a contract default, so the wire always includes it but a
 * lenient server might not: `.default()` keeps the parsed shape total either way,
 * which is what makes the type assertion below hold.
 *
 * `expires_in` is not bounded to a positive number here on purpose. A zero or
 * negative TTL is a real answer from a misconfigured backend, and rejecting it as
 * a *contract* error would report the wrong problem; the refresh timer clamps it
 * instead (see `MIN_REFRESH_DELAY_MS`).
 */
export const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().int(),
  token_type: z.string().default("bearer"),
});

/**
 * The BFF's own response — the only session shape the browser is allowed to see.
 * No refresh token appears here, and that absence is the point of the whole
 * route: it is validated so a future change that starts leaking one fails a test
 * rather than a security review.
 *
 * It used to carry an `identity` alongside the grant, because the access token
 * names nobody and there was no endpoint to ask. `GET /api/session/me` is that
 * endpoint, so a grant is now just a grant — and, usefully, the login response no
 * longer echoes an address back at whoever typed it.
 */
export const sessionGrantSchema = z.object({
  accessToken: z.string().min(1),
  expiresIn: z.number().int(),
});

export type SessionGrantDto = z.infer<typeof sessionGrantSchema>;

/**
 * The schemas are hand-written, so nothing but the compiler stops them drifting
 * from the generated contract. These aliases make a regeneration that renames or
 * retypes a field fail `tsc` here — at the one place that could then hand a
 * malformed object onward — rather than at runtime in front of a user.
 *
 * The check is mutual for the same reason it is in `schemas/deliveries.ts`:
 * one-directional assignability only catches a field being *added*.
 */
type Expect<T extends true> = T;
type Matches<A, B> = A extends B ? (B extends A ? true : false) : false;

type _LoginMatchesContract = Expect<Matches<z.infer<typeof loginRequestSchema>, LoginRequestDto>>;
type _RegisterMatchesContract = Expect<
  Matches<z.infer<typeof registerRequestSchema>, RegisterRequestDto>
>;
type _RefreshMatchesContract = Expect<
  Matches<z.infer<typeof refreshRequestSchema>, RefreshRequestDto>
>;
type _RegisterResponseMatchesContract = Expect<
  Matches<z.infer<typeof registerResponseSchema>, RegisterResponseDto>
>;
type _TokenResponseMatchesContract = Expect<
  Matches<z.infer<typeof tokenResponseSchema>, TokenResponseDto>
>;
