"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ErrorState } from "@/components/feedback/error-state";
import { SkeletonPanel } from "@/components/feedback/skeleton-block";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { StatusPill } from "@/components/ui/status-pill";
import { TimeAgo } from "@/components/ui/time-ago";
import { useCan } from "@/features/auth/hooks/use-permissions";
import { EndpointForm } from "@/features/endpoints/components/endpoint-form";
import { FAILURE_THRESHOLD } from "@/features/endpoints/components/endpoint-list";
import { useDeleteEndpoint } from "@/features/endpoints/hooks/use-delete-endpoint";
import { useEndpoint } from "@/features/endpoints/hooks/use-endpoints";
import { useUpdateEndpoint } from "@/features/endpoints/hooks/use-update-endpoint";
import { useToast } from "@/features/toast/hooks/use-toast";
import { shortId } from "@/lib/utils/format";

/**
 * One endpoint: what it is, what it is subscribed to, and the two things you can
 * do to it.
 *
 * There is no secret anywhere on this screen, and there cannot be — `GET
 * /endpoints/{id}` answers with `EndpointResponse`, which has no such field. The
 * page says so out loud rather than leaving a user hunting for a "reveal"
 * button that does not exist, because the contract's guarantee is only useful if
 * somebody understands it.
 */

export interface EndpointDetailScreenProps {
  id: string;
}

export function EndpointDetailScreen({ id }: EndpointDetailScreenProps) {
  const canManage = useCan("endpoints.manage");
  const router = useRouter();
  const toast = useToast();
  const { endpoint, isLoading, error, refetch } = useEndpoint(id);

  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const update = useUpdateEndpoint(id, {
    onUpdated: () =>
      toast({
        tone: "success",
        title: "Endpoint saved",
        description: "New deliveries use the updated URL and subscriptions.",
      }),
  });

  const remove = useDeleteEndpoint(id, {
    onDeleted: () => router.replace("/endpoints"),
  });

  if (error) {
    return (
      <ErrorState
        title="This endpoint didn't load"
        description="It may have been deleted, or the request failed on the way. The list is still there."
        onRetry={refetch}
        retryLabel="Reload"
      />
    );
  }

  if (isLoading || endpoint === null) {
    return <SkeletonPanel rows={5} />;
  }

  return (
    <div className="mx-auto flex w-full max-w-[860px] flex-col gap-6">
      <header className="flex flex-col gap-3">
        <Link
          href="/endpoints"
          className="text-muted hover:text-text w-fit text-[13px] transition-colors duration-100"
        >
          ← All endpoints
        </Link>

        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-text min-w-0 text-[20px] leading-tight font-semibold break-all">
            {endpoint.url}
          </h1>
          <StatusPill state={endpoint.isActive ? "success" : "pending"} size="sm">
            {endpoint.isActive ? "Active" : "Disabled"}
          </StatusPill>
        </div>

        <p className="text-faint font-mono text-[12px]">
          {shortId(endpoint.id)} · registered <TimeAgo value={endpoint.createdAt} />
          {endpoint.failureCount > 0
            ? ` · ${endpoint.failureCount}/${FAILURE_THRESHOLD} consecutive failures`
            : null}
        </p>
      </header>

      {!endpoint.isActive ? (
        <Panel
          // `alert` because this is why the page looks the way it does, and a
          // reader who lands here from a link has no other way to find out.
          role="alert"
          variant="raised"
          header="This endpoint is not receiving deliveries"
        >
          <p className="text-muted max-w-[62ch] text-[14px] leading-relaxed">
            Hookforge disables an endpoint after {FAILURE_THRESHOLD} consecutive failed deliveries,
            so a permanently broken URL stops consuming retries. Fix the destination, then re-enable
            it — that also resets the failure counter.
          </p>
          {canManage ? (
            <div className="mt-4">
              <Button
                variant="secondary"
                loading={update.isPending}
                onClick={() => update.update({ isActive: true })}
              >
                Re-enable endpoint
              </Button>
            </div>
          ) : null}
        </Panel>
      ) : null}

      {canManage ? (
        <Panel as="section" aria-label="Endpoint settings" header="Settings">
          <EndpointForm
            mode="edit"
            initial={{ url: endpoint.url, eventTypes: endpoint.eventTypes }}
            submitting={update.isPending}
            errors={update.fieldErrors}
            onDirty={update.clearErrors}
            onSubmit={(values) => update.update({ url: values.url, eventTypes: values.eventTypes })}
            footer={
              <div className="flex flex-wrap items-center justify-between gap-3">
                {endpoint.isActive ? (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={update.isPending}
                    onClick={() => update.update({ isActive: false })}
                  >
                    Pause deliveries
                  </Button>
                ) : (
                  <span />
                )}

                <Button type="submit" loading={update.isPending}>
                  Save changes
                </Button>
              </div>
            }
          />
        </Panel>
      ) : (
        <Panel as="section" header="Subscriptions">
          <p>{endpoint.eventTypes.join(", ")}</p>
          <p>Only workspace admins can change endpoint settings.</p>
        </Panel>
      )}

      <Panel as="section" aria-label="Signing secret" header="Signing secret">
        <p className="text-muted max-w-[62ch] text-[14px] leading-relaxed">
          The secret was shown once, when this endpoint was created, and Hookforge does not return
          it from this page or the API. That is deliberate: a secret that can be re-read is a secret
          that can be re-read by whoever gets into the console. If you have lost it, delete this
          endpoint and register it again.
        </p>
      </Panel>

      {canManage ? (
        <Panel as="section" aria-label="Danger zone" header="Delete this endpoint">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-muted max-w-[48ch] text-[14px] leading-relaxed">
              Endpoints with delivery history cannot be deleted. Pause deliveries instead.
            </p>
            <Button variant="danger" onClick={() => setConfirmingDelete(true)}>
              Delete endpoint
            </Button>
          </div>
        </Panel>
      ) : null}

      <Dialog open={canManage && confirmingDelete} onOpenChange={setConfirmingDelete}>
        {canManage && confirmingDelete ? (
          <DialogContent
            title="Delete this endpoint?"
            description="Deletion is available only before an endpoint has delivery history."
            size="sm"
            footer={
              <>
                <Button variant="ghost" onClick={() => setConfirmingDelete(false)}>
                  Keep it
                </Button>
                <Button variant="danger" loading={remove.isPending} onClick={remove.remove}>
                  Delete endpoint
                </Button>
              </>
            }
          >
            <p className="text-text font-mono text-[13px] break-all">{endpoint.url}</p>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}
