import type { ApiKeyCreateDto, ApiKeyCreatedDto, ApiKeyDto } from "./dto";
import { apiRequest, type RequestScope } from "./fetcher";
import {
  apiKeyCreatedResponseSchema,
  apiKeyCreateSchema,
  apiKeyResponseSchema,
} from "./schemas/api-keys";
import { parseList } from "./schemas/parse";

/**
 * The API-keys resource, as HTTP — and the half of the phase-6 surface that
 * scopes by **header**, not path.
 *
 * Members, invitations and audit put the workspace in the URL and ignore
 * `X-Workspace-Id`; this resource is the inverse: `/api/v1/api-keys` names no
 * workspace, and the header the fetcher already attaches (the switcher's
 * ambient selection, `getActiveWorkspace()`) is what scopes every call. That is
 * why nothing here takes a `workspaceId` parameter — adding one would imply a
 * choice these routes cannot read. The split is the backend's data-plane/
 * management-plane seam, restated: keys live where API callers live.
 *
 * Reads are open to every role; create and delete are admin-gated for JWTs but
 * *allowed* for API keys themselves (a key may mint and revoke keys — the data
 * plane keeps its capability). The browser is always a JWT, so the console only
 * meets the JWT half.
 */

const API_KEYS_PATH = "/api/v1/api-keys";

/** Path-encoded, so an id from a route param cannot escape into the URL's shape. */
function apiKeyPath(id: string): string {
  return `${API_KEYS_PATH}/${encodeURIComponent(id)}`;
}

export function listApiKeys({ signal }: RequestScope = {}): Promise<ApiKeyDto[]> {
  return apiRequest(API_KEYS_PATH, {
    signal,
    parse: (data) => parseList(apiKeyResponseSchema, data),
  });
}

/**
 * The one call on this resource that answers with a secret. The
 * `ApiKeyCreatedDto` this returns carries `raw_key` exactly once — every later
 * read omits it — and it is the caller's job to split it off immediately;
 * `toApiKeySecret` exists so the reveal dialog holds a transient value and the
 * cache never does. Nothing here logs or stores it.
 */
export function createApiKey(
  body: ApiKeyCreateDto,
  { signal }: RequestScope = {},
): Promise<ApiKeyCreatedDto> {
  return apiRequest(API_KEYS_PATH, {
    method: "POST",
    body: apiKeyCreateSchema.parse(body),
    signal,
    parse: (data) => apiKeyCreatedResponseSchema.parse(data),
  });
}

/**
 * 204, so there is no body to parse and nothing to return. A *soft* revoke:
 * `is_active` flips and the row stays in the list, so the table shows a dead
 * key as dead rather than losing it — the refetch after this resolves is what
 * makes the flip visible.
 */
export async function revokeApiKey(id: string, { signal }: RequestScope = {}): Promise<void> {
  await apiRequest<void>(apiKeyPath(id), { method: "DELETE", signal });
}
