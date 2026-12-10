"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";

import { ErrorState } from "@/components/feedback/error-state";
import { SkeletonPanel } from "@/components/feedback/skeleton-block";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { SkeletonRows } from "@/components/feedback/skeleton-block";
import {
  useRegisterCommands,
  type CommandRegistration,
} from "@/features/command/hooks/use-command-registry";
import { useCan } from "@/features/auth/hooks/use-permissions";
import { AttemptTimeline } from "@/features/deliveries/components/attempt-timeline";
import { DeliveryDetail } from "@/features/deliveries/components/delivery-detail";
import { ReplayButton } from "@/features/deliveries/components/replay-button";
import { ReplayConfirmDialog } from "@/features/deliveries/components/replay-confirm-dialog";
import { useDelivery, useDeliveryAttempts } from "@/features/deliveries/hooks/use-delivery";
import { useReplayDelivery } from "@/features/deliveries/hooks/use-replay-delivery";
import { useEndpointsMap } from "@/features/endpoints/hooks/use-endpoints";

/**
 * One delivery, as the backend models it: a read model and a log.
 *
 * The two are separate queries because they are separate things — the delivery's
 * counters advance while this page is open, the attempts behind them never
 * change once written — and separate loading states, so the header does not wait
 * on the timeline.
 *
 * Phase 4 gives the screen its one action. Replay appears **only** for a
 * dead-letter delivery, and as absence rather than a disabled button for every
 * other state: the state diagram directly below already explains where the
 * delivery is in its life, and a greyed control would restate that as a
 * mystery ("why can't I?") instead of letting the timeline answer it.
 */

export interface DeliveryDetailScreenProps {
  id: string;
}

export function DeliveryDetailScreen({ id }: DeliveryDetailScreenProps) {
  const canReplay = useCan("deliveries.replay");

  const { delivery, isLoading, error, refetch } = useDelivery(id);
  const attempts = useDeliveryAttempts(id);
  const endpoints = useEndpointsMap();

  const { replay, isPending } = useReplayDelivery();
  const [confirming, setConfirming] = useState(false);

  const replayable = canReplay && delivery?.state === "dead_letter";

  const openConfirm = useCallback(() => setConfirming(true), []);

  /**
   * The palette entry, registered whether or not the button renders: a row that
   * vanishes teaches the user the palette cannot be trusted to hold everything,
   * so an un-replayable delivery shows the command disabled instead. Registered
   * above the early returns because hooks must run on every render path — while
   * the delivery is still loading the entry is simply disabled.
   */
  const commands = useMemo<CommandRegistration[]>(
    () => [
      {
        id: "delivery:replay",
        label: "Replay delivery",
        group: "Actions",
        // The words people reach for that are not in the label.
        keywords: ["retry", "resend", "clone", "dead letter"],
        disabled: !replayable,
        run: openConfirm,
      },
    ],
    [replayable, openConfirm],
  );
  useRegisterCommands(commands);

  if (error) {
    return (
      <ErrorState
        title="This delivery didn't load"
        description="It may belong to another workspace, or the request failed on the way. The board is still there."
        onRetry={refetch}
      />
    );
  }

  if (isLoading || delivery === null) {
    return <SkeletonPanel rows={5} />;
  }

  return (
    <div className="mx-auto flex w-full max-w-[860px] flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <Link
          href="/deliveries"
          className="text-muted hover:text-text text-[13px] transition-colors duration-100"
        >
          ← All deliveries
        </Link>

        <div className="flex flex-wrap items-center gap-2.5">
          {replayable ? (
            <ReplayButton size="sm" pending={isPending} onReplay={openConfirm} />
          ) : null}

          {/* `router.refresh()` would re-run the *server* render, which holds none
              of this — every byte on the page came from a client query. */}
          <Button variant="ghost" size="sm" onClick={refetch}>
            Refresh
          </Button>
        </div>
      </header>

      <Panel as="section" aria-label="Delivery">
        <DeliveryDetail delivery={delivery} endpoint={endpoints.get(delivery.endpointId) ?? null} />
      </Panel>

      <Panel as="section" aria-label="Attempts" header={`Attempts (${delivery.attemptCount})`}>
        {attempts.error ? (
          <ErrorState
            title="The attempt log didn't load"
            description="The delivery above is still accurate — only its history failed to arrive."
            onRetry={attempts.refetch}
            retryLabel="Reload"
          />
        ) : attempts.isLoading ? (
          <SkeletonRows rows={3} />
        ) : (
          <AttemptTimeline attempts={attempts.attempts} />
        )}
      </Panel>

      {/* Confirm-then-close, like the board: the header button keeps spinning
          via `isPending` and the toast carries the clone's id. */}
      <ReplayConfirmDialog
        delivery={canReplay && confirming ? delivery : null}
        endpoint={endpoints.get(delivery.endpointId) ?? null}
        pending={isPending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          replay(delivery.id);
          setConfirming(false);
        }}
      />
    </div>
  );
}
