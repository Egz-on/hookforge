/**
 * Every cache address the endpoints slice uses, in one object.
 *
 * String-keyed invalidation drift is a classic cache bug: a mutation that
 * invalidates `["endpoints"]` while a query registered `["endpoint", "list"]`
 * fails silently and shows stale rows, and nothing about the code says so. A
 * factory makes the two spellings impossible to disagree — and makes a
 * hierarchical invalidation (`endpointKeys.all` catching every list *and* every
 * detail) a property of the shape rather than a convention.
 *
 * `as const` throughout so the tuples are literal types, which is what lets a
 * typo in a key fail `tsc` instead of quietly addressing a cache entry nothing
 * writes.
 *
 * These are *not* scoped by workspace, and that is deliberate:
 * `WorkspaceProvider` invalidates everything outside the `session` namespace
 * when the selection changes, so a switch refetches under the new
 * `X-Workspace-Id` with the previous data still on screen. Putting the workspace
 * in the key instead would keep both workspaces' caches alive at once — which
 * sounds like an optimisation and is really a way for one workspace's rows to be
 * served after a permission change.
 */
export const endpointKeys = {
  all: ["endpoints"] as const,
  list: () => [...endpointKeys.all, "list"] as const,
  detail: (id: string) => [...endpointKeys.all, "detail", id] as const,
};
