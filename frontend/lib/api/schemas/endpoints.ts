import { z } from "zod";

import {
  MAX_EVENT_TYPES,
  MAX_EVENT_TYPE_LENGTH,
  MAX_SECRET_LENGTH,
  MAX_URL_LENGTH,
  MIN_SECRET_LENGTH,
} from "@/lib/contract-limits";

import type { EndpointCreateDto, EndpointCreatedDto, EndpointDto, EndpointUpdateDto } from "../dto";

import { isoDateTime, type Expect, type Matches } from "./parse";

/**
 * `/api/v1/endpoints`, validated at the edge — the Pydantic analog on this side
 * of the wire.
 *
 * A response is untrusted input regardless of who sent it: an old deployment, a
 * proxy's error page, or a contract that moved under us all produce JSON that a
 * type assertion happily lies about. Parsing turns that into a thrown error at
 * the boundary instead of `undefined.toFixed()` three components deep — and
 * `normalizeError` is what turns the throw into an `AppError('contract')`.
 *
 * These moved here from `lib/domain/schemas.ts` when the client methods in
 * `lib/api/endpoints.ts` landed. The old placement had a real argument — a
 * delivery DTO is parsed on its way to a view-model, and the mapper lives in
 * `lib/domain` — but the parse belongs with the *transport*, and `lib/api` may
 * not import `lib/domain`. Splitting them left the adapter unable to validate
 * its own responses.
 */

/**
 * The read model, and the shape this app sees on every path but one.
 *
 * There is deliberately no `secret` here, and no `.passthrough()` either: Zod
 * strips unknown keys, so a backend that ever started echoing a secret on a read
 * would have it dropped at this line rather than cached, logged and rendered.
 * That is the strongest guarantee available to a client — the backend's own
 * (`EndpointCreatedResponse` is a separate model) is what makes it unnecessary.
 *
 * `url` is a plain string, not `z.url()`. The backend is the authority on what a
 * legal endpoint URL is — it applies SSRF rules this app cannot and must not
 * reproduce — and rejecting a stored value here would blank a list over a URL
 * the server was perfectly happy to keep.
 */
export const endpointResponseSchema = z.object({
  created_at: isoDateTime,
  event_types: z.array(z.string()),
  failure_count: z.number().int().nonnegative(),
  id: z.uuid(),
  is_active: z.boolean(),
  url: z.string(),
});

/**
 * The 201 body, and the only place a signing secret exists on the wire.
 *
 * `.min(1)` on the secret rather than a length range: the contract declares the
 * 16–256 bound on the *request*, and holding the response to it would make an
 * endpoint unusable because the server chose a format we did not predict. What
 * matters here is that it is present and non-empty — a blank secret would open
 * the reveal dialog on nothing, which is worse than failing.
 */
export const endpointCreatedResponseSchema = endpointResponseSchema.extend({
  secret: z.string().min(1),
});

/**
 * The create request. Validated on the way *out*, which is not belt-and-braces:
 * `EndpointCreate` is `additionalProperties: false`, so a stray key is a 422
 * rather than an ignored field, and this is the line that catches one before the
 * round-trip.
 *
 * No `resource.action` rule on the event types — that is a *form* rule, not a
 * contract rule (`openapi.json` declares only `maxLength: 255`), and enforcing
 * it here would make this app reject subscriptions the server accepts. It lives
 * in `features/endpoints/schemas.ts`, where the message is copy.
 */
export const endpointCreateSchema = z.object({
  url: z.string().min(1).max(MAX_URL_LENGTH),
  event_types: z.array(z.string().max(MAX_EVENT_TYPE_LENGTH)).max(MAX_EVENT_TYPES),
  secret: z.string().min(MIN_SECRET_LENGTH).max(MAX_SECRET_LENGTH).nullish(),
});

/**
 * The patch. Every field optional *and* nullable, exactly as the contract has
 * it — `null` is how the backend spells "not provided" in an `anyOf`, so a
 * schema that only allowed `undefined` would reject a body this app is entitled
 * to send.
 *
 * The mutation layer still omits rather than nulls (see `useUpdateEndpoint`):
 * sending `url: null` and omitting `url` mean the same thing to FastAPI, and
 * omitting is the one that cannot be misread as "clear it".
 */
export const endpointUpdateSchema = z.object({
  url: z.string().min(1).max(MAX_URL_LENGTH).nullish(),
  event_types: z.array(z.string().max(MAX_EVENT_TYPE_LENGTH)).max(MAX_EVENT_TYPES).nullish(),
  is_active: z.boolean().nullish(),
});

type _EndpointMatchesContract = Expect<
  Matches<z.infer<typeof endpointResponseSchema>, EndpointDto>
>;
type _EndpointCreatedMatchesContract = Expect<
  Matches<z.infer<typeof endpointCreatedResponseSchema>, EndpointCreatedDto>
>;
/**
 * The two request guards compare against the generated type one-directionally,
 * and that is not laziness: `openapi-typescript` renders an optional nullable
 * field as `secret?: string | null`, while Zod's `.nullish()` infers
 * `secret?: string | null | undefined`. The two are the same set of values and
 * different types, so `Matches` cannot hold. What we actually need — that this
 * app never builds a body the contract rejects — is exactly assignability *to*
 * the DTO, which is what is asserted.
 */
type _EndpointCreateSatisfiesContract = Expect<
  z.infer<typeof endpointCreateSchema> extends EndpointCreateDto ? true : false
>;
type _EndpointUpdateSatisfiesContract = Expect<
  z.infer<typeof endpointUpdateSchema> extends EndpointUpdateDto ? true : false
>;
