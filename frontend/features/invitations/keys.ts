/**
 * Query keys for the invitations slice.
 *
 * `as const` throughout so the keys stay readonly tuples TanStack can hash
 * structurally. Not workspace-scoped — `WorkspaceProvider` invalidates
 * everything outside the `session` namespace on a workspace switch — and read
 * from the members slice too: removing a member cascades onto their pending
 * invitations, and the factory is what lets that invalidation name this key
 * without spelling it by hand.
 */
export const invitationKeys = {
  all: ["invitations"] as const,
  list: () => [...invitationKeys.all, "list"] as const,
};
