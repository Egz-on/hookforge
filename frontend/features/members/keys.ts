/**
 * Query keys for the members slice.
 *
 * `as const` throughout so the keys stay readonly tuples TanStack can hash
 * structurally. Deliberately **not** workspace-scoped: `WorkspaceProvider`
 * invalidates everything outside the `session` namespace on a workspace
 * switch, so a key that carried the id would be a second owner of the same
 * invariant — and a stale entry under the previous workspace would survive it.
 */
export const memberKeys = {
  all: ["members"] as const,
  list: () => [...memberKeys.all, "list"] as const,
};
