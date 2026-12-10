import { z } from "zod";

import { MAX_API_KEY_NAME_LENGTH } from "@/lib/contract-limits";

import type { ApiKeyCreateDto, ApiKeyCreatedDto, ApiKeyDto } from "../dto";

import { isoDateTime, type Expect, type Matches } from "./parse";

/**
 * `/api/v1/api-keys`, validated at the edge.
 *
 * The same create-only-secret split the endpoints resource pioneered: the list
 * item never carries a key, the 201 body is the one shape on the wire that
 * does, and the two are separate schemas so a read path that ever echoed a
 * secret would have it stripped at this line rather than cached and rendered.
 */

/**
 * The list item. Revocation is soft server-side — `is_active` flips and the row
 * stays — so a revoked key keeps appearing here, which is what lets the table
 * show *that* it was revoked rather than quietly losing a row someone may still
 * be debugging against.
 */
export const apiKeyResponseSchema = z.object({
  created_at: isoDateTime,
  expires_at: isoDateTime.nullable(),
  id: z.uuid(),
  is_active: z.boolean(),
  last_used_at: isoDateTime.nullable(),
  name: z.string(),
});

/**
 * The 201 body, and the only place a raw key exists on the wire. `.min(1)`
 * rather than a format check: the key's shape is the backend's to choose, and
 * what matters here is that it is present and non-empty — a blank secret would
 * open the reveal dialog on nothing, which is worse than failing.
 */
export const apiKeyCreatedResponseSchema = z.object({
  created_at: isoDateTime,
  id: z.uuid(),
  name: z.string(),
  raw_key: z.string().min(1),
});

/**
 * The create body. No name-uniqueness rule — the backend has none, so two keys
 * named "production" are two rows, not a 409 — and `expires_at` nullish because
 * omitting it is how a caller asks for a key that never expires.
 */
export const apiKeyCreateSchema = z.object({
  name: z.string().min(1).max(MAX_API_KEY_NAME_LENGTH),
  expires_at: isoDateTime.nullish(),
});

type _ApiKeyMatchesContract = Expect<Matches<z.infer<typeof apiKeyResponseSchema>, ApiKeyDto>>;
type _ApiKeyCreatedMatchesContract = Expect<
  Matches<z.infer<typeof apiKeyCreatedResponseSchema>, ApiKeyCreatedDto>
>;
/**
 * One-directional for the request shape — `.nullish()` infers `| undefined`
 * where the generator writes `?: string | null`, so mutual matching would fail
 * on exactly the field that is correct (see `schemas/alerts.ts`).
 */
type _ApiKeyCreateSatisfiesContract = Expect<
  z.infer<typeof apiKeyCreateSchema> extends ApiKeyCreateDto ? true : false
>;
