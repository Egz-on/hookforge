"use client";

import { AlertDialog, AlertDialogContent } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { Delivery, Endpoint } from "@/lib/domain/types";
import { shortId } from "@/lib/utils/format";

/**
 * The sentence that stands between a click and a duplicate webhook.
 *
 * A replay has no server-side idempotency dedupe — confirming twice is two
 * clones, two deliveries, two invoices paid at the receiver — so the dialog's
 * whole job is to make the clone semantics legible *before* the decision. That
 * is why it is an `AlertDialog` (an interruption demanding an answer, immune to
 * outside clicks) and why the description spells out all three consequences
 * instead of asking "are you sure?".
 *
 * The confirming control is a plain `Button`, not a Radix `Action`, on purpose:
 * an Action closes on click, which would hide the very `loading` state the
 * `pending` prop exists to show. The caller owns `delivery` and therefore owns
 * when the dialog leaves — clearing it on confirm for an instant dismissal, or
 * on settle for a watched one.
 */

export interface ReplayConfirmDialogProps {
  /** `null` closes the dialog — the caller holds which delivery is being confirmed. */
  delivery: Delivery | null;
  /** Names the destination when the caller has it; `null` falls back to the endpoint id. */
  endpoint?: Endpoint | null;
  onCancel(): void;
  onConfirm(): void;
  pending?: boolean;
}

export function ReplayConfirmDialog({
  delivery,
  endpoint = null,
  onCancel,
  onConfirm,
  pending = false,
}: ReplayConfirmDialogProps) {
  return (
    <AlertDialog
      open={delivery !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      {delivery === null ? null : (
        <AlertDialogContent
          title="Replay this delivery?"
          description="Hookforge will clone the message and enqueue a brand-new delivery to the same endpoint. The original's history is untouched. Replaying twice delivers twice."
          size="sm"
          action={
            <Button loading={pending} onClick={onConfirm}>
              Replay
            </Button>
          }
        >
          <p className="text-muted text-[14px] leading-relaxed">
            Delivery <span className="text-text font-mono text-[13px]">{shortId(delivery.id)}</span>{" "}
            to{" "}
            {endpoint ? (
              <span className="text-text font-mono text-[13px] break-all">{endpoint.url}</span>
            ) : (
              // The endpoint may be gone — its deliveries outlive it, and so
              // does their replayability.
              <span className="text-text font-mono text-[13px]">
                {shortId(delivery.endpointId)}
              </span>
            )}
            .
          </p>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}
