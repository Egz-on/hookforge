import type { EndpointCreateDto, EndpointCreatedDto, EndpointDto, EndpointUpdateDto } from "./dto";
import { apiRequest, type RequestScope } from "./fetcher";
import { parseList } from "./schemas/parse";
import {
  endpointCreateSchema,
  endpointCreatedResponseSchema,
  endpointResponseSchema,
  endpointUpdateSchema,
} from "./schemas/endpoints";

/**
 * The endpoints resource, as HTTP.
 *
 * This is the only file in the app that knows `GET /api/v1/endpoints` exists.
 * Everything above it asks a hook, and the hook asks this — which is what keeps
 * a path change to one diff and stops a component from ever holding a URL.
 *
 * Every method returns a **DTO**, not a view-model, and that is the dependency
 * rule rather than a preference: `lib/api` may not import `lib/domain` (see
 * `eslint.config.mjs`), so the mapper cannot live here. `features/endpoints/hooks`
 * is where a DTO becomes an `Endpoint`, and it is the last place a wire field
 * name is spoken.
 *
 * `apiRequest` and not `apiFetch`: it is what attaches the bearer, runs
 * `401 → refresh → retry once`, and scopes the call to the selected workspace
 * through `X-Workspace-Id`. A cold tab holds no access token, so a list read
 * refreshes first and succeeds on its retry.
 */

const ENDPOINTS_PATH = "/api/v1/endpoints";

/** Path-encoded, so an id from a route param cannot escape into the URL's shape. */
function endpointPath(id: string): string {
  return `${ENDPOINTS_PATH}/${encodeURIComponent(id)}`;
}

export function listEndpoints({ signal }: RequestScope = {}): Promise<EndpointDto[]> {
  return apiRequest(ENDPOINTS_PATH, {
    signal,
    parse: (data) => parseList(endpointResponseSchema, data),
  });
}

export function getEndpoint(id: string, { signal }: RequestScope = {}): Promise<EndpointDto> {
  return apiRequest(endpointPath(id), {
    signal,
    parse: (data) => endpointResponseSchema.parse(data),
  });
}

/**
 * The one call in the contract that answers with a secret.
 *
 * The body is validated on the way *out* as well as in: `EndpointCreate` is
 * `additionalProperties: false`, so a stray key is a 422 rather than a field the
 * server ignores, and catching it here costs no round-trip.
 *
 * The `EndpointCreatedDto` this returns carries the secret, and it is the
 * caller's job to split it off immediately — `toCreatedEndpoint` exists so that
 * splitting is one call rather than a manual `delete`. Nothing here caches,
 * logs, or stores it.
 */
export function createEndpoint(
  body: EndpointCreateDto,
  { signal }: RequestScope = {},
): Promise<EndpointCreatedDto> {
  return apiRequest(ENDPOINTS_PATH, {
    method: "POST",
    body: endpointCreateSchema.parse(body),
    signal,
    parse: (data) => endpointCreatedResponseSchema.parse(data),
  });
}

/**
 * Returns an `EndpointResponse` — never a secret. That is the backend's
 * guarantee (a `PATCH` cannot answer with `EndpointCreatedResponse`) and the
 * schema below is what holds this app to it: an extra key would be stripped, not
 * forwarded.
 */
export function updateEndpoint(
  id: string,
  patch: EndpointUpdateDto,
  { signal }: RequestScope = {},
): Promise<EndpointDto> {
  return apiRequest(endpointPath(id), {
    method: "PATCH",
    body: endpointUpdateSchema.parse(patch),
    signal,
    parse: (data) => endpointResponseSchema.parse(data),
  });
}

/** 204, so there is no body to parse and nothing to return. */
export async function deleteEndpoint(id: string, { signal }: RequestScope = {}): Promise<void> {
  await apiRequest<void>(endpointPath(id), { method: "DELETE", signal });
}
