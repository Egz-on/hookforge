"use client";

import { useCallback, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { Textarea } from "@/components/ui/textarea";
import type { EventSendOutcome } from "@/lib/domain/types";
import { cn } from "@/lib/utils/cn";
import { shortId } from "@/lib/utils/format";
import { fieldErrorsFrom } from "@/lib/utils/field-errors";

import { parseJsonObject, sendTestEventSchema, type SendTestEventValues } from "../schemas";

/**
 * Firing a test event, and the panel where the idempotency contract is taught.
 *
 * Two things make this more than a form. The payload is free JSON, so it is
 * parsed in a `try` and never `eval`'d, and an unparsable body blocks the submit
 * with a message rather than reaching the API. And the result banner reads the
 * *HTTP status* — 202 for a new dispatch, 200 for an idempotency hit — which is
 * a distinction a developer has to see happen once to believe.
 */

const DEFAULT_PAYLOAD = '{\n  "id": "test-1",\n  "amount": 4200\n}';

export interface SendTestEventPanelProps {
  onSend(values: {
    eventType: string;
    payload: Record<string, unknown>;
    idempotencyKey: string;
  }): void;
  /** `null` before the first send and while one is in flight. */
  result: EventSendOutcome | null;
  submitting?: boolean;
  /** Server-side field errors (`eventType`, `payload`, `idempotencyKey`). */
  errors?: Record<string, string>;
  onDirty?(): void;
}

const EMPTY: Record<string, string> = {};

export function SendTestEventPanel({
  onSend,
  result,
  submitting = false,
  errors = EMPTY,
  onDirty,
}: SendTestEventPanelProps) {
  const [values, setValues] = useState<SendTestEventValues>({
    eventType: "",
    payload: DEFAULT_PAYLOAD,
    idempotencyKey: "",
  });
  const [localErrors, setLocalErrors] = useState<Record<string, string>>(EMPTY);

  const shown = { ...errors, ...localErrors };

  const set = useCallback(
    <K extends keyof SendTestEventValues>(key: K, value: SendTestEventValues[K]) => {
      setValues((current) => ({ ...current, [key]: value }));
      setLocalErrors(EMPTY);
      onDirty?.();
    },
    [onDirty],
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmed: SendTestEventValues = {
      eventType: values.eventType.trim(),
      payload: values.payload,
      idempotencyKey: values.idempotencyKey.trim(),
    };

    const parsed = sendTestEventSchema.safeParse(trimmed);
    if (!parsed.success) {
      setLocalErrors(fieldErrorsFrom(parsed.error));
      return;
    }

    // Non-null by construction: the schema's own `isJsonObject` refinement is
    // what let us get here, and re-parsing is cheaper than threading the parsed
    // object out of a Zod refinement.
    const payload = parseJsonObject(trimmed.payload);
    if (payload === null) return;

    setLocalErrors(EMPTY);
    onSend({ ...trimmed, payload });
  }

  return (
    <Panel as="section" aria-label="Send a test event" header="Send a test event" variant="raised">
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <p className="text-muted max-w-[62ch] text-[14px] leading-relaxed">
          Hookforge fans the event out to every active endpoint subscribed to this type, one
          delivery each. Nothing here is a simulation — these are real deliveries on the board.
        </p>

        <Field
          label="Event type"
          required
          help="The type your endpoints subscribed to. An event nobody subscribes to is still accepted — it just fans out to nobody."
          error={shown.eventType}
        >
          {(control) => (
            <Input
              {...control}
              value={values.eventType}
              onChange={(event) => set("eventType", event.target.value)}
              placeholder="order.created"
              autoComplete="off"
              spellCheck={false}
              disabled={submitting}
              className="font-mono text-[13px]"
            />
          )}
        </Field>

        <Field
          label="Payload"
          required
          help="A JSON object. It is delivered verbatim and signed as-is."
          error={shown.payload}
        >
          {(control) => (
            <Textarea
              {...control}
              code
              rows={8}
              value={values.payload}
              onChange={(event) => set("payload", event.target.value)}
              disabled={submitting}
              spellCheck={false}
            />
          )}
        </Field>

        <Field
          label="Idempotency key"
          help="Optional. Send the same key twice and Hookforge returns the first message instead of dispatching a second one."
          error={shown.idempotencyKey}
        >
          {(control) => (
            <div className="flex gap-2">
              <Input
                {...control}
                value={values.idempotencyKey}
                onChange={(event) => set("idempotencyKey", event.target.value)}
                placeholder="Leave blank to always dispatch"
                autoComplete="off"
                spellCheck={false}
                disabled={submitting}
                className="font-mono text-[13px]"
              />
              <Button
                type="button"
                variant="ghost"
                // `crypto.randomUUID` from the platform — a uuid package would be
                // a dependency for one line of a test panel.
                onClick={() => set("idempotencyKey", crypto.randomUUID())}
                disabled={submitting}
                className="shrink-0"
              >
                Generate
              </Button>
            </div>
          )}
        </Field>

        <div className="flex justify-end">
          <Button type="submit" loading={submitting}>
            Send event
          </Button>
        </div>
      </form>

      {result ? <SendResultBanner result={result} /> : null}
    </Panel>
  );
}

/**
 * What the server answered, in the terms the contract uses.
 *
 * `accepted` comes from the status line, not from `duplicate` — that is the
 * whole lesson — and the banner says which status it was, because a developer
 * reading this panel is usually here to find out exactly that.
 */
function SendResultBanner({ result }: { result: EventSendOutcome }) {
  const count = result.deliveryIds.length;

  return (
    <div
      // `status`, not `alert`: a duplicate is an outcome, not a failure, and
      // interrupting whatever is being read out to announce a successful send
      // would be the wrong register for both cases.
      role="status"
      className={cn(
        "mt-5 flex flex-col gap-1.5 rounded-[10px] border p-3.5 text-[13px]",
        result.accepted
          ? "border-success/40 bg-[color-mix(in_srgb,var(--status-success)_10%,transparent)]"
          : "border-pending/40 bg-[color-mix(in_srgb,var(--status-pending)_10%,transparent)]",
      )}
    >
      <p
        className={cn("font-semibold", result.accepted ? "text-success-text" : "text-pending-text")}
      >
        {result.accepted
          ? `202 Accepted — ${count} ${count === 1 ? "delivery" : "deliveries"} queued`
          : "200 OK — duplicate, the existing message was returned"}
      </p>

      <p className="text-muted leading-relaxed">
        {result.accepted
          ? "The engine has the event. Watch it land on the deliveries board."
          : "That idempotency key had already been accepted, so nothing new was dispatched — the deliveries below belong to the original message."}
      </p>

      <p className="text-faint font-mono text-[12px]">
        message {shortId(result.messageId)}
        {count > 0 ? ` · ${count} delivery ${count === 1 ? "id" : "ids"}` : " · no subscribers"}
      </p>
    </div>
  );
}
