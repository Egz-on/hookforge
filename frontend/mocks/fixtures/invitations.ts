import type { InvitationDto } from "@/lib/api/dto";

import { SEEDED_USER } from "./users";

/**
 * The invitation directory — mutable, because Phase 6 writes it from three
 * directions at once: an admin creates and revokes rows, a member removal
 * cascades onto them, and a *public* accept consumes one. A frozen array could
 * model none of those, and the accept flow in particular is a state machine —
 * the same token answers 200, then 404 — that only a store can express.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * MOCK-ONLY TOKEN CONVENTION — read this before writing an accept spec.
 *
 * The raw accept token for an invitation is deterministically
 *
 *     `inv-tok-${invitation_id}`
 *
 * In production the raw token exists in exactly two places: the email that
 * carried it and the hash column that verifies it. It is NEVER in the create
 * response (`InvitationResponse` omits it on purpose) and never recoverable
 * afterwards. A test has no inbox, so without a bridge the accept flow would be
 * unreachable from a spec that only holds the `invitation_id` the console can
 * see. The deterministic derivation IS that bridge: hold an id, construct the
 * link. It models the *lookup* (token → invitation), not the secrecy — which is
 * why the create handler must still never put it in a response body.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export const INVITATION_IDS = {
  /** Pending, for the seeded owner workspace — the row an accept spec redeems. */
  pendingDana: "4b8e2f61-9c05-4d73-a1f8-3e6b0d92c547",
  /** Expired, permanently — the row that makes the 410 path reachable. */
  expiredMiriam: "8d3a1c96-2e74-4f08-b5d1-7a9c4e60f213",
} as const;

export const invitationFixtures = [
  {
    id: INVITATION_IDS.pendingDana,
    workspace_id: SEEDED_USER.workspaceId,
    email: "dana@hookforge.dev",
    role: "member",
    /**
     * Deliberately NOT `created_at + 72h`: that rule is create-*time* behaviour
     * (modelled in the handler), and a seed that obeyed it would silently expire
     * the first time the suite ran three days after this literal was written —
     * turning "pending" specs red on a calendar schedule. Determinism over
     * plausibility: this row stays pending for years.
     */
    expires_at: "2028-01-01T00:00:00.000Z",
    created_at: "2026-07-28T09:30:00.000Z",
  },
  {
    // 72 hours after creation, both firmly in the past — this one honours the
    // rule precisely because being expired forever is what it is for.
    id: INVITATION_IDS.expiredMiriam,
    workspace_id: SEEDED_USER.workspaceId,
    email: "miriam@hookforge.dev",
    role: "viewer",
    expires_at: "2026-06-04T10:00:00.000Z",
    created_at: "2026-06-01T10:00:00.000Z",
  },
] satisfies InvitationDto[];

let invitations: InvitationDto[] = [...invitationFixtures];

let minted = 0;

/**
 * Same counter-shaped v4 as `users.ts`, under a fixture-local prefix so an
 * invitation id can never collide with a user id no matter how the counters
 * interleave — a failing test should print the same id on every run.
 */
function nextInvitationId(): string {
  minted += 1;
  return `1f4c0000-0000-4000-8000-${minted.toString(16).padStart(12, "0")}`;
}

/** The raw token an invitation's emailed link would carry — see the convention above. */
export function invitationTokenFor(invitationId: string): string {
  return `inv-tok-${invitationId}`;
}

export function listInvitationRows(workspaceId: string): InvitationDto[] {
  // A copy, so a handler that sorts or splices its result cannot reorder the
  // store as a side effect.
  return invitations.filter((invitation) => invitation.workspace_id === workspaceId);
}

/**
 * Workspace-scoped on purpose: the revoke route must answer 404 for a foreign
 * id exactly as it does for a missing one, so the lookup that feeds it cannot
 * be allowed to find rows across workspaces.
 */
export function findInvitationRow(workspaceId: string, invitationId: string): InvitationDto | null {
  return (
    invitations.find(
      (invitation) => invitation.id === invitationId && invitation.workspace_id === workspaceId,
    ) ?? null
  );
}

/**
 * The accept flow's entry point: raw token → row. Derivation instead of a
 * stored map means a deleted row's token dies with it — which is exactly the
 * backend's "revoked and never-existed are indistinguishable" 404, for free.
 */
export function findInvitationRowByToken(token: string): InvitationDto | null {
  return invitations.find((invitation) => invitationTokenFor(invitation.id) === token) ?? null;
}

export function createInvitationRow(
  workspaceId: string,
  email: string,
  role: string,
): InvitationDto {
  const now = Date.now();

  const invitation: InvitationDto = {
    id: nextInvitationId(),
    workspace_id: workspaceId,
    email,
    role,
    // `InvitationDefaults.EXPIRY_HOURS = 72`, the backend's number. No duplicate
    // check anywhere: two invites for one address are two rows, by design.
    expires_at: new Date(now + 72 * 60 * 60_000).toISOString(),
    created_at: new Date(now).toISOString(),
  };

  // Newest first, matching the repository's `created_at.desc()` list order.
  invitations = [invitation, ...invitations];
  return invitation;
}

/** Hard delete — there is no status column; the audit ledger is the durable record. */
export function deleteInvitationRow(invitationId: string): boolean {
  const before = invitations.length;
  invitations = invitations.filter((invitation) => invitation.id !== invitationId);
  return invitations.length < before;
}

/**
 * The member-removal cascade: every pending invitation for this address in this
 * workspace dies with the membership, so a still-valid emailed link cannot let
 * a removed member walk straight back in. Case-insensitive because the backend
 * matches with `casefold()` — the invite may be differently-cased than the
 * account, and the security path must close the hole anyway.
 *
 * Returns the deleted rows: the handler audits each one, and only it knows the
 * actor.
 */
export function deleteInvitationsForEmail(workspaceId: string, email: string): InvitationDto[] {
  const target = email.toLowerCase();
  const removed = invitations.filter(
    (invitation) =>
      invitation.workspace_id === workspaceId && invitation.email.toLowerCase() === target,
  );

  invitations = invitations.filter((invitation) => !removed.includes(invitation));
  return removed;
}

export function resetInvitationStore(): void {
  invitations = [...invitationFixtures];
  minted = 0;
}
