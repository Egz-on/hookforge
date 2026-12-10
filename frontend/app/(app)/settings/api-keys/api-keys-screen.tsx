"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";

import { ErrorState } from "@/components/feedback/error-state";
import { SkeletonPanel } from "@/components/feedback/skeleton-block";
import { AlertDialog, AlertDialogContent } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PermissionDeniedState } from "@/components/ui/permission-denied-state";
import { ApiKeyRevealDialog } from "@/features/api-keys/components/api-key-reveal-dialog";
import { ApiKeysTable } from "@/features/api-keys/components/api-keys-table";
import { CreateApiKeyDialog } from "@/features/api-keys/components/create-api-key-dialog";
import { useApiKeys } from "@/features/api-keys/hooks/use-api-keys";
import { useCreateApiKey } from "@/features/api-keys/hooks/use-create-api-key";
import { useRevokeApiKey } from "@/features/api-keys/hooks/use-revoke-api-key";
import { Can } from "@/features/auth/components/can";
import { useCan } from "@/features/auth/hooks/use-permissions";
import { useCurrentWorkspace } from "@/features/auth/providers/workspace-provider";
import type { ApiKeySecret, ApiKeySummary } from "@/lib/domain/types";

/**
 * The API-keys settings section, and the one file in this route that knows how
 * the pieces connect.
 *
 * It lives in `app/` rather than in `features/api-keys/components/` because it
 * composes across slices — the RBAC gate comes from auth, the data from
 * api-keys — and the dependency rule is explicit that only the routing layer
 * may. Every component it mounts is prop-driven and storyable on its own.
 *
 * No outer max-width wrapper: the settings layout already provides the frame,
 * so this screen is a fragment — its own container would nest one measure
 * inside another and the two would fight over the gap.
 *
 * The list is open to every role; only the mutations are admin-floored. So
 * `canManage` gates the create button and the Revoke column, and the list
 * itself renders for a viewer untouched — a section that hid readable data
 * would be claiming an authority the backend does not.
 */

/** `?panel=new` is how the ⌘K palette reaches the create dialog from anywhere. */
const PANEL_PARAM = "panel";
const CREATE_PANEL = "new";

export function ApiKeysScreen() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const panel = searchParams.get(PANEL_PARAM);

  // The selection gates the list query — see `useApiKeys` for the race this
  // closes for multi-workspace accounts.
  const { workspaceId } = useCurrentWorkspace();
  const { apiKeys, isLoading, error, isForbidden, refetch } = useApiKeys(workspaceId);
  const canManage = useCan("apikeys.manage");

  /**
   * The dialog is open because the *button* was pressed or because the URL
   * says so, and both are read during render rather than synchronised in an
   * effect — an effect that mirrored `?panel=` into state would flash the
   * dialog closed on a deep link. The `canManage` guard covers the deep link
   * too: a viewer pasting `?panel=new` gets the list, not a form whose submit
   * can only 403.
   */
  const [requestedLocally, setRequestedLocally] = useState(false);
  const creating = canManage && (requestedLocally || panel === CREATE_PANEL);

  /**
   * The raw key's one and only home. Local state in a screen that unmounts,
   * never the query cache — which is inspectable in devtools, serialisable,
   * and would outlive the dialog. Same rule as the endpoint signing secret.
   */
  const [revealed, setRevealed] = useState<ApiKeySecret | null>(null);
  const [revoking, setRevoking] = useState<ApiKeySummary | null>(null);

  const closePanel = useCallback(() => {
    setRequestedLocally(false);
    // The param is cleared so the dialog does not reopen on a Back press or a
    // reload of the page the user is now looking at.
    if (panel !== null) router.replace(pathname, { scroll: false });
  }, [panel, pathname, router]);

  const create = useCreateApiKey({
    // The form closes first, then the reveal opens — one commit, so the key
    // is never on screen beside the form that minted it.
    onCreated: (secret) => {
      closePanel();
      setRevealed(secret);
    },
  });

  const revoke = useRevokeApiKey({ onRevoked: () => setRevoking(null) });

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-text text-[24px] leading-tight font-semibold tracking-[-0.01em]">
            API keys
          </h1>
          <p className="text-muted mt-2 max-w-[62ch] text-[14px] leading-relaxed">
            Keys authenticate server-to-server calls to this workspace&apos;s data-plane API —
            sending events, reading deliveries. Each key&apos;s value is shown exactly once, when it
            is created.
          </p>
        </div>

        <Can capability="apikeys.manage">
          <Button onClick={() => setRequestedLocally(true)}>New API key</Button>
        </Can>
      </header>

      {isForbidden ? (
        <PermissionDeniedState
          title="You don't have access to this workspace's API keys"
          hint="Your membership here doesn't cover it — ask a workspace admin if you need it."
        />
      ) : error ? (
        <ErrorState
          title="The API keys didn't load"
          description="Retrying re-runs just this request — your session and everything else on screen stay as they are."
          onRetry={refetch}
        />
      ) : isLoading ? (
        <SkeletonPanel rows={4} />
      ) : apiKeys.length === 0 ? (
        <EmptyState
          entrance
          title="No API keys yet"
          description="Mint one and your servers can call Hookforge directly. You will see its value exactly once, at that moment."
          action={
            canManage ? (
              <Button onClick={() => setRequestedLocally(true)}>New API key</Button>
            ) : undefined
          }
        />
      ) : (
        <ApiKeysTable
          apiKeys={apiKeys}
          canManage={canManage}
          pendingId={revoke.pendingId}
          onRevoke={setRevoking}
        />
      )}

      <CreateApiKeyDialog
        open={creating}
        onOpenChange={(open) => (open ? setRequestedLocally(true) : closePanel())}
        onSubmit={(values) => create.create(values)}
        pending={create.isPending}
        errors={create.fieldErrors}
        onDirty={create.clearErrors}
      />

      <ApiKeyRevealDialog
        secret={revealed}
        // The only copy this app holds is dropped here. Nothing wrote it to
        // the cache — `use-create-api-key.test.tsx` proves that — so this
        // really is the end of it, which is what the dialog warned about.
        onClose={() => setRevealed(null)}
      />

      {/* An alert dialog, not a plain one: revocation is one-way, and the
          alert semantics — announced urgently, no outside-click ambiguity,
          Cancel takes initial focus — are the shape of a one-way decision. */}
      <AlertDialog open={revoking !== null} onOpenChange={(open) => !open && setRevoking(null)}>
        {revoking ? (
          <AlertDialogContent
            title="Revoke this API key?"
            description="Requests using it start failing immediately, and revocation cannot be undone. The row stays in the list as a record."
            cancelLabel="Keep it"
            action={
              <Button
                variant="danger"
                loading={revoke.isPending}
                onClick={() => revoke.revoke(revoking.id)}
              >
                Revoke key
              </Button>
            }
          >
            <p className="text-text font-mono text-[13px] break-all">{revoking.name}</p>
          </AlertDialogContent>
        ) : null}
      </AlertDialog>
    </>
  );
}
