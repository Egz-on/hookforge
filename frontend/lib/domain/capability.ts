/**
 * Roles and capabilities — the one file where a backend role becomes a set of
 * frontend affordances.
 *
 * Components never ask "am I an owner?"; they ask "may I `members.manage`?".
 * The difference is what survives role churn: adding a `billing-admin` role
 * later touches the map below and nothing else, whereas a `role === "owner"`
 * scattered through fifty gates is un-auditable and drifts. The capability set
 * is also what makes the gate testable as a pure matrix — role × capability —
 * independent of any rendered tree.
 *
 * None of this is authorization. The backend resolves the caller's role per
 * request (`require_workspace_role`) and its 403 is the only real check; these
 * sets exist so the UI can hide affordances a request would only bounce. A
 * stale set costs one toast, never an escalation.
 */

/**
 * The contract's four roles, ranked `viewer < member < admin < owner` by the
 * backend's `MembershipDefaults`. The phase plan named three; the contract
 * grew `viewer` before this file was written, which is exactly the churn the
 * capability indirection exists to absorb.
 */
export type WorkspaceRole = "owner" | "admin" | "member" | "viewer";

export const WORKSPACE_ROLES: readonly WorkspaceRole[] = ["owner", "admin", "member", "viewer"];

/**
 * What a role picker may offer. `owner` is deliberately absent: the backend
 * answers 409 to any attempt to assign it (`CannotRemoveOwnerError` — the
 * owner is single and untouchable, ownership transfer does not exist), so
 * offering it would be offering a request that can only fail.
 */
export const ASSIGNABLE_ROLES: readonly Exclude<WorkspaceRole, "owner">[] = [
  "admin",
  "member",
  "viewer",
];

/**
 * Namespaced verbs rather than nouns, so a gate reads as the sentence it is:
 * `useCan("members.manage")`. Read and manage are separate capabilities even
 * where today's roles grant both, because the backend separates them too —
 * `GET /api-keys` admits every role while `POST` requires admin.
 */
export type Capability =
  | "members.read"
  | "members.manage"
  | "invitations.manage"
  | "audit.read"
  | "apikeys.read"
  | "apikeys.manage"
  | "endpoints.manage"
  | "events.send"
  | "deliveries.replay";

/** The empty set, shared — a stable identity for consumers' dependency arrays. */
export const NO_CAPABILITIES: ReadonlySet<Capability> = new Set();

/**
 * Admin and owner grant the same set on purpose: every phase-6 route gates on
 * "admin or higher", and what distinguishes an owner is not a capability but a
 * fact about a *row* (the owner cannot be demoted or removed) — which is the
 * member list's business, not a gate's.
 */
const ADMIN_CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>([
  "members.read",
  "members.manage",
  "invitations.manage",
  "audit.read",
  "apikeys.read",
  "apikeys.manage",
  "endpoints.manage",
  "events.send",
  "deliveries.replay",
]);

const READ_ONLY_CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>(["apikeys.read"]);
const MEMBER_CAPABILITIES: ReadonlySet<Capability> = new Set<Capability>([
  "apikeys.read",
  "events.send",
  "deliveries.replay",
]);

const CAPABILITIES_BY_ROLE: Record<WorkspaceRole, ReadonlySet<Capability>> = {
  owner: ADMIN_CAPABILITIES,
  admin: ADMIN_CAPABILITIES,
  member: MEMBER_CAPABILITIES,
  viewer: READ_ONLY_CAPABILITIES,
};

/**
 * Total: an unknown role narrows to `viewer`, never throws. The `/me` contract
 * keeps `role` a plain string precisely so a new backend role cannot break a
 * deployed client's deserializer — this is the client's half of that bargain,
 * and least-privilege is the only safe reading of a word it does not know.
 */
export function roleFromString(value: string): WorkspaceRole {
  return value === "owner" || value === "admin" || value === "member" ? value : "viewer";
}

export function roleToCapabilities(role: WorkspaceRole): ReadonlySet<Capability> {
  return CAPABILITIES_BY_ROLE[role];
}
