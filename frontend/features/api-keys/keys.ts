/**
 * Query keys for the API-keys slice.
 *
 * Deliberately *not* workspace-scoped, even though the resource is: the
 * `X-Workspace-Id` header scopes every request, and `WorkspaceProvider`
 * invalidates everything outside the `session` namespace when the selection
 * changes. A workspace id in the key would be a second copy of that fact, and
 * two copies of one fact is how a switcher shows the old workspace's keys
 * under the new workspace's name.
 *
 * No `detail` key, and that is the contract's shape rather than an omission:
 * there is no `GET /api-keys/{id}` — the list is the only read this resource
 * has, and the one response that carries more than the list does (the 201's
 * raw key) is forbidden from entering the cache at all.
 */
export const apiKeyKeys = {
  all: ["api-keys"] as const,
  list: () => [...apiKeyKeys.all, "list"] as const,
};
