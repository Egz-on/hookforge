"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog, DialogContent } from "@/components/ui/dialog";

/**
 * The signing secret, shown once.
 *
 * The contract puts the secret on exactly one response — the 201 from
 * `POST /endpoints` — and every later read omits it. This dialog is where that
 * guarantee meets a person: the value lives in the caller's local state, it is
 * never written to the query cache, a URL, or web storage, and when the dialog
 * closes it is gone.
 *
 * So the interesting design problem is not showing a string, it is making the
 * *consequence* legible before somebody dismisses it. Hence `dismissable={false}`
 * — no Escape, no overlay click, no close button — and an explicit checkbox that
 * gates the only way out. That is a deliberate trap, and it is the right one:
 * the alternative is a user who reflexively hits Escape and has permanently lost
 * the credential their integration needs.
 */

export interface SecretRevealDialogProps {
  /** `null` when there is nothing to reveal — the dialog is closed. */
  secret: string | null;
  endpointUrl: string;
  /** The caller drops its own copy of the secret here. */
  onClose(): void;
}

export function SecretRevealDialog({ secret, endpointUrl, onClose }: SecretRevealDialogProps) {
  return (
    <Dialog open={secret !== null} onOpenChange={(open) => !open && onClose()}>
      {secret === null ? null : (
        /**
         * Keyed by the secret, which is how the confirmation resets without an
         * effect that writes state: a new secret is a new component, so it
         * arrives with `acknowledged` false. Creating a second endpoint in one
         * session must ask again — a checkbox that came pre-ticked would let
         * somebody dismiss a value they never looked at.
         */
        <RevealContent key={secret} secret={secret} endpointUrl={endpointUrl} onClose={onClose} />
      )}
    </Dialog>
  );
}

function RevealContent({
  secret,
  endpointUrl,
  onClose,
}: {
  secret: string;
  endpointUrl: string;
  onClose(): void;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  const secretRef = useRef<HTMLElement>(null);

  return (
    <DialogContent
      title="Save your signing secret"
      description="This is the only time Hookforge will show it. It is not stored anywhere this page can read it back — closing this dialog is the end of it."
      size="md"
      dismissable={false}
      footer={
        <Button onClick={onClose} disabled={!acknowledged}>
          Done
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-muted text-[14px] leading-relaxed">
          Sign every delivery to{" "}
          <span className="text-text font-mono text-[13px] break-all">{endpointUrl}</span> with this
          secret, and verify the <code className="font-mono text-[13px]">X-Signature</code> header
          on the receiving end.
        </p>

        <div className="border-hairline bg-panel relative flex items-start gap-3 rounded-[10px] border p-3">
          {/* `<code>` and not an `<input>`: a value in a form control is one
                  browser autofill heuristic away from being offered to a
                  password manager, and it would sit in the DOM as something a
                  form serialiser could pick up. `break-all` because a secret has
                  no word boundaries and would otherwise overflow the dialog. */}
          <code
            ref={secretRef}
            data-testid="endpoint-secret"
            // B1: the value wipes in once the dialog settles (`globals.css`).
            // Only the clip animates. The value stays a text node.
            className="hf-secret-reveal text-text min-w-0 flex-1 font-mono text-[13px] leading-relaxed break-all select-all"
          >
            {secret}
          </code>

          <CopyButton
            value={secret}
            fallbackRef={secretRef}
            label="Copy secret"
            className="border-hairline text-text hover:border-accent shrink-0 cursor-pointer rounded-[8px] border px-2.5 py-1.5 text-[12px] font-semibold"
          />

          {/* B1: the hairline under the field, drawn from the left as the
              value appears. Inside the rounded corners, over the field's own
              bottom border. */}
          <span
            aria-hidden="true"
            className="hf-secret-rule bg-accent pointer-events-none absolute right-2.5 -bottom-px left-2.5 h-px"
          />
        </div>

        {/* A real checkbox rather than a second button, because the two
                actions are not equivalent: acknowledging is a statement about
                what the user has done, and closing is what they do next. Fusing
                them into one "I've saved it, close" button makes the dangerous
                path the fastest one. */}
        <label className="text-text flex cursor-pointer items-start gap-2.5 text-[14px] leading-relaxed">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
            className="accent-accent mt-[3px] size-4 shrink-0 cursor-pointer"
          />
          I have copied the secret. I understand it cannot be shown again.
        </label>
      </div>
    </DialogContent>
  );
}
