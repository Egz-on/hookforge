"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { ErrorState } from "@/components/feedback/error-state";
import { SkeletonPanel } from "@/components/feedback/skeleton-block";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { useCan } from "@/features/auth/hooks/use-permissions";
import { EndpointForm } from "@/features/endpoints/components/endpoint-form";
import { EndpointList } from "@/features/endpoints/components/endpoint-list";
import { SecretRevealDialog } from "@/features/endpoints/components/secret-reveal-dialog";
import { SendTestEventPanel } from "@/features/endpoints/components/send-test-event-panel";
import { useCreateEndpoint } from "@/features/endpoints/hooks/use-create-endpoint";
import { useDeleteEndpoint } from "@/features/endpoints/hooks/use-delete-endpoint";
import { useEndpoints } from "@/features/endpoints/hooks/use-endpoints";
import { useSendTestEvent } from "@/features/endpoints/hooks/use-send-test-event";
import type { CreatedEndpoint, Endpoint } from "@/lib/domain/types";

/**
 * The endpoints console, and the one file in this route that knows how the
 * pieces connect.
 *
 * It lives in `app/` rather than in `features/endpoints/components/` because it
 * composes across slices — and the dependency rule is explicit that only the
 * routing layer may. Every component it mounts is prop-driven and storyable on
 * its own; this is where the hooks are, exactly as `shell-root.tsx` is for the
 * shell.
 */

/**
 * `?panel=` is how the ⌘K palette reaches this screen from anywhere else in the
 * console: a command cannot open a dialog in a component that is not mounted, so
 * it navigates and the URL says what to open. It is also a shareable link to the
 * create form, which is a small bonus of doing it this way rather than with a
 * module-level event bus.
 */
const PANEL_PARAM = "panel";
const CREATE_PANEL = "new";
const SEND_PANEL = "send";

export function EndpointsScreen() {
  const canManage = useCan("endpoints.manage");
  const canSend = useCan("events.send");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const panel = searchParams.get(PANEL_PARAM);

  const { endpoints, isLoading, error, refetch } = useEndpoints();

  /**
   * The dialog is open because the *button* was pressed or because the URL says
   * so, and both are read during render rather than synchronised in an effect.
   * An effect that mirrored `?panel=` into state would render once with the
   * dialog closed and then again with it open — a visible flash on a deep link,
   * and a cascading render the compiler is right to object to.
   */
  const [requestedLocally, setRequestedLocally] = useState(false);
  const creating = canManage && (requestedLocally || panel === CREATE_PANEL);

  /**
   * The secret's one and only home. Local state in a screen that unmounts, never
   * the query cache — which is inspectable in devtools, serialisable, and would
   * outlive the dialog. See faza3.md § *Secret one-time reveal*.
   */
  const [revealed, setRevealed] = useState<CreatedEndpoint | null>(null);
  const [deleting, setDeleting] = useState<Endpoint | null>(null);

  const sendPanel = useRef<HTMLDivElement>(null);

  const closePanel = useCallback(() => {
    setRequestedLocally(false);
    // The param is cleared so the dialog does not reopen on a Back press, and so
    // a reload of the page the user is now looking at does not put it up again.
    if (panel !== null) router.replace(pathname, { scroll: false });
  }, [panel, pathname, router]);

  useEffect(() => {
    if (panel !== SEND_PANEL) return;

    sendPanel.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    // Focus, not just scroll: arriving from a keyboard-driven palette and being
    // left with focus on `<body>` means the next Tab starts from the top of the
    // document, which is the opposite of what the command promised.
    sendPanel.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [panel]);

  const create = useCreateEndpoint({
    onCreated: (created) => {
      closePanel();
      setRevealed(created);
    },
  });

  const remove = useDeleteEndpoint(deleting?.id ?? "", { onDeleted: () => setDeleting(null) });
  const send = useSendTestEvent();

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-text text-[24px] leading-tight font-semibold tracking-[-0.01em]">
            Endpoints
          </h1>
          <p className="text-muted mt-2 max-w-[62ch] text-[14px] leading-relaxed">
            A URL Hookforge POSTs to, and the event types it wants. Every matching event fans out to
            one delivery per active endpoint.
          </p>
        </div>

        {canManage ? <Button onClick={() => setRequestedLocally(true)}>New endpoint</Button> : null}
      </header>

      {error ? (
        <ErrorState
          title="The endpoints didn't load"
          description="Retrying re-runs just this request — your session and everything else on screen stay as they are."
          onRetry={refetch}
        />
      ) : isLoading ? (
        <SkeletonPanel rows={4} />
      ) : (
        <EndpointList
          endpoints={endpoints}
          empty={
            <EmptyState
              entrance
              title="No endpoints yet"
              description="Register one and Hookforge will start delivering to it. You will see its signing secret exactly once, at that moment."
              action={
                canManage ? (
                  <Button onClick={() => setRequestedLocally(true)}>New endpoint</Button>
                ) : undefined
              }
            />
          }
          actions={
            canManage
              ? (endpoint) => (
                  <span className="inline-flex gap-1.5">
                    <Link
                      href={`/endpoints/${endpoint.id}`}
                      className="border-hairline text-text hover:border-accent rounded-[8px] border px-2.5 py-1.5 text-[12px] font-semibold transition-colors duration-100"
                    >
                      Edit
                      <VisuallyHidden>{` ${endpoint.url}`}</VisuallyHidden>
                    </Link>
                    <Button variant="ghost" size="sm" onClick={() => setDeleting(endpoint)}>
                      Delete
                      <VisuallyHidden>{` ${endpoint.url}`}</VisuallyHidden>
                    </Button>
                  </span>
                )
              : undefined
          }
        />
      )}

      {canSend ? (
        <div ref={sendPanel} id="send-test-event">
          <SendTestEventPanel
            onSend={(values) =>
              send.send({
                eventType: values.eventType,
                payload: values.payload,
                idempotencyKey: values.idempotencyKey === "" ? null : values.idempotencyKey,
              })
            }
            result={send.result}
            submitting={send.isPending}
            errors={send.fieldErrors}
            onDirty={send.reset}
          />
        </div>
      ) : null}

      <Dialog
        open={creating}
        onOpenChange={(open) => (open ? setRequestedLocally(true) : closePanel())}
      >
        {creating ? (
          <DialogContent
            title="New endpoint"
            description="Hookforge will sign every delivery to this URL. You will see the signing secret once, right after it is created."
            size="lg"
          >
            <EndpointForm
              mode="create"
              submitting={create.isPending}
              errors={create.fieldErrors}
              onDirty={create.clearErrors}
              onSubmit={(values) =>
                create.create({
                  url: values.url,
                  eventTypes: values.eventTypes,
                  secret: values.secret === "" ? null : values.secret,
                })
              }
              footer={
                <div className="flex justify-end gap-2.5">
                  <Button type="button" variant="ghost" onClick={closePanel}>
                    Cancel
                  </Button>
                  <Button type="submit" loading={create.isPending}>
                    Create endpoint
                  </Button>
                </div>
              }
            />
          </DialogContent>
        ) : null}
      </Dialog>

      <SecretRevealDialog
        secret={revealed?.secret ?? null}
        endpointUrl={revealed?.endpoint.url ?? ""}
        // The only copy this app holds is dropped here. There is no second
        // reference — nothing wrote it to the cache — so this really is the end
        // of it, which is what the dialog's confirmation warned about.
        onClose={() => setRevealed(null)}
      />

      <Dialog
        open={canManage && deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
      >
        {canManage && deleting ? (
          <DialogContent
            title="Delete this endpoint?"
            description="Endpoints with delivery history cannot be deleted. Pause deliveries to stop sending while preserving history."
            size="sm"
            footer={
              <>
                <Button variant="ghost" onClick={() => setDeleting(null)}>
                  Keep it
                </Button>
                <Button variant="danger" loading={remove.isPending} onClick={remove.remove}>
                  Delete endpoint
                </Button>
              </>
            }
          >
            <p className="text-text font-mono text-[13px] break-all">{deleting.url}</p>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}
