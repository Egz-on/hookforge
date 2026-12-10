"use client";

import { useEffect, useState } from "react";

import { ErrorState } from "@/components/feedback/error-state";
import { SkeletonPanel } from "@/components/feedback/skeleton-block";
import { AlertDialog, AlertDialogContent } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { PermissionDeniedState } from "@/components/ui/permission-denied-state";
import { useNow } from "@/components/ui/use-now";
import { useCan } from "@/features/auth/hooks/use-permissions";
import { useSession } from "@/features/auth/providers/session-provider";
import { useCurrentWorkspace } from "@/features/auth/providers/workspace-provider";
import { InvitationsTable } from "@/features/invitations/components/invitations-table";
import { InviteMemberDialog } from "@/features/invitations/components/invite-member-dialog";
import { useInvitations } from "@/features/invitations/hooks/use-invitations";
import { useRevokeInvitation } from "@/features/invitations/hooks/use-revoke-invitation";
import { useSendInvitation } from "@/features/invitations/hooks/use-send-invitation";
import { MembersTable } from "@/features/members/components/members-table";
import { useMembers } from "@/features/members/hooks/use-members";
import { useRemoveMember } from "@/features/members/hooks/use-remove-member";
import { useUpdateMemberRole } from "@/features/members/hooks/use-update-member-role";
import { useSessionRecheck } from "@/features/toast/hooks/use-session-recheck";
import type { Invitation, Member } from "@/lib/domain/types";
import { shortId } from "@/lib/utils/format";

/**
 * The members settings section, and the one file in this route that knows how
 * the pieces connect. It lives in `app/` because it composes across slices —
 * the RBAC gate from auth, the roster from members, the invitations from
 * their own slice — and the dependency rule is explicit that only the routing
 * layer may. Every component it mounts is prop-driven and storyable on its
 * own; the hooks take the workspace id from here, because this is the one
 * layer allowed to read the selection.
 *
 * No outer max-width wrapper: the settings layout already provides the frame,
 * so this screen is a fragment — its own container would nest one measure
 * inside another and the two would fight over the gap.
 *
 * Two denials, one surface. `!canRead` is the gate answering from the cached
 * role — cheap, and it also *disables the queries* (a `null` workspace id) so
 * a viewer's visit does not spend two requests that can only 403. `isForbidden`
 * is the server answering after the role changed under an open tab — the
 * stale-role race — and it renders the same denied state, because to the
 * person reading it the two are the same fact.
 */

export function MembersScreen() {
  const { workspaceId } = useCurrentWorkspace();
  const canRead = useCan("members.read");
  const canManage = useCan("members.manage");
  const { session } = useSession();
  const now = useNow();

  const members = useMembers(canRead ? workspaceId : null);
  const invitations = useInvitations(canRead ? workspaceId : null);

  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [revoking, setRevoking] = useState<Invitation | null>(null);

  // `?? ""` mirrors the endpoints screen's `deleting?.id ?? ""` dance: the
  // mutations only ever fire from controls that render once a workspace is
  // selected, so the empty id is never sent.
  const changeRole = useUpdateMemberRole(workspaceId ?? "");
  const removeMember = useRemoveMember(workspaceId ?? "", { onRemoved: () => setRemoving(null) });
  const sendInvitation = useSendInvitation(workspaceId ?? "", { onSent: () => setInviting(false) });
  const revokeInvitation = useRevokeInvitation(workspaceId ?? "", {
    onRevoked: () => setRevoking(null),
  });

  const currentUserId = session?.userId ?? null;
  const denied = !canRead || members.isForbidden || invitations.isForbidden;

  // A *promotion* produces no request at all from a denied screen — nothing
  // 403s, so nothing funnels into a recheck — which would leave a freshly
  // promoted admin staring at this denial until something else touched the
  // session. Landing on the denied state re-asks once.
  const recheckSession = useSessionRecheck();
  useEffect(() => {
    if (denied) recheckSession();
  }, [denied, recheckSession]);

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-text text-[24px] leading-tight font-semibold tracking-[-0.01em]">
            Members
          </h1>
          {/* The id-only roster, said out loud: MemberResponse carries no
              email, so pretending otherwise is not an option. */}
          <p className="text-muted mt-2 max-w-[62ch] text-[14px] leading-relaxed">
            Everyone with access to this workspace, and the role that scopes what they may do.
            Members are listed by account id — the API attaches no email address to a membership.
          </p>
        </div>

        {canManage ? <Button onClick={() => setInviting(true)}>Invite member</Button> : null}
      </header>

      {denied ? (
        <PermissionDeniedState
          title="You don't have access to the member list"
          hint={
            canRead
              ? "Your role in this workspace just changed and no longer includes reading members. Ask a workspace admin if you need it back."
              : "Reading the member list takes the members.read capability, which admins and owners hold. Ask a workspace admin if you need it."
          }
        />
      ) : (
        <>
          <section aria-label="Workspace members">
            {members.error ? (
              <ErrorState
                title="The members didn't load"
                description="Retrying re-runs just this request — your session and everything else on screen stay as they are."
                onRetry={members.refetch}
              />
            ) : members.isLoading ? (
              <SkeletonPanel rows={3} header={false} />
            ) : (
              <MembersTable
                members={members.members}
                currentUserId={currentUserId}
                canManage={canManage}
                pendingUserId={changeRole.pendingId ?? removeMember.pendingId}
                onChangeRole={changeRole.update}
                onRemove={setRemoving}
              />
            )}
          </section>

          <section aria-labelledby="pending-invitations-heading" className="flex flex-col gap-3">
            <h2
              id="pending-invitations-heading"
              className="font-display text-text text-[17px] leading-tight font-semibold"
            >
              Pending invitations
            </h2>
            {invitations.error ? (
              <ErrorState
                title="The invitations didn't load"
                description="Retrying re-runs just this request — the member list stays as it is."
                onRetry={invitations.refetch}
              />
            ) : invitations.isLoading ? (
              <SkeletonPanel rows={2} header={false} />
            ) : (
              <InvitationsTable
                invitations={invitations.invitations}
                canManage={canManage}
                now={now}
                onRevoke={setRevoking}
              />
            )}
          </section>
        </>
      )}

      <InviteMemberDialog
        open={inviting}
        onOpenChange={(open) => {
          setInviting(open);
          // A dismissed dialog must not keep contradicting the next one.
          if (!open) sendInvitation.clearErrors();
        }}
        onSubmit={sendInvitation.send}
        pending={sendInvitation.isPending}
        errors={sendInvitation.fieldErrors}
        onDirty={sendInvitation.clearErrors}
      />

      {/* An interruption demanding a decision, so it wears `alertdialog`
          semantics: Cancel takes initial focus, no outside-click dismiss, and
          closing restores focus to the row control that opened it. */}
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        {removing ? (
          <AlertDialogContent
            title="Remove this member?"
            description="They lose access immediately, and their pending invitations to this workspace are revoked with them — an emailed link must not let them walk back in."
            cancelLabel="Keep them"
            action={
              <Button
                variant="danger"
                loading={removeMember.isPending}
                onClick={() => removeMember.remove(removing.userId)}
              >
                Remove member
              </Button>
            }
          >
            <p className="text-text font-mono text-[13px]">{shortId(removing.userId)}</p>
            {removing.userId === currentUserId ? (
              // The backend has no self-guard, deliberately — so the confirm
              // owns saying what "yes" means here.
              <p className="text-muted mt-2 text-[13px] leading-relaxed">
                This is you. Removing yourself ends your own access to this workspace the moment it
                lands.
              </p>
            ) : null}
          </AlertDialogContent>
        ) : null}
      </AlertDialog>

      <AlertDialog open={revoking !== null} onOpenChange={(open) => !open && setRevoking(null)}>
        {revoking ? (
          <AlertDialogContent
            title="Revoke this invitation?"
            description="The emailed link stops working immediately, and answers as if it never existed. Inviting them again means sending a new one."
            cancelLabel="Keep it"
            action={
              <Button
                variant="danger"
                loading={revokeInvitation.isPending}
                onClick={() => revokeInvitation.revoke(revoking.id)}
              >
                Revoke invitation
              </Button>
            }
          >
            <p className="text-text font-mono text-[13px] break-all">{revoking.email}</p>
          </AlertDialogContent>
        ) : null}
      </AlertDialog>
    </>
  );
}
