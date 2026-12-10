"use client";

import { useCallback, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { fieldErrorsFrom } from "@/lib/utils/field-errors";

import {
  MAX_SECRET_LENGTH,
  MIN_SECRET_LENGTH,
  endpointCreateFormSchema,
  endpointEditFormSchema,
  looksPrivate,
  type EndpointFormValues,
} from "../schemas";
import { EventTypeSubscriptionEditor } from "./event-type-subscription-editor";
import { SsrfHint } from "./ssrf-hint";

/**
 * Registering and editing an endpoint, in one form.
 *
 * Two modes rather than two components, because the difference is exactly one
 * field: the secret exists only at create time. The contract has no rotation
 * endpoint, so an edit form that showed a secret field would be offering
 * something the API cannot do.
 *
 * It owns its draft and nothing else. Submitting is the caller's business — the
 * form does not know whether it is talking to a mutation, and it never sees an
 * error type. `errors` arrives as a plain `field → message` map, which is the
 * same shape whether it came from Zod in this tab or from a 422 a round-trip
 * later, so there is one rendering path instead of two.
 */

export type EndpointFormMode = "create" | "edit";

export interface EndpointFormProps {
  mode: EndpointFormMode;
  initial?: { url: string; eventTypes: readonly string[] };
  onSubmit(values: EndpointFormValues): void;
  /** Server-side field errors — merged under this form's own, which are fresher. */
  errors?: Record<string, string>;
  /** Called on any edit, so a stale server error stops contradicting the field. */
  onDirty?(): void;
  submitting?: boolean;
  submitLabel?: string;
  footer?: React.ReactNode;
  formId?: string;
}

const EMPTY: Record<string, string> = {};

export function EndpointForm({
  mode,
  initial,
  onSubmit,
  errors = EMPTY,
  onDirty,
  submitting = false,
  submitLabel,
  footer,
  formId,
}: EndpointFormProps) {
  const [url, setUrl] = useState(initial?.url ?? "");
  const [eventTypes, setEventTypes] = useState<string[]>([...(initial?.eventTypes ?? [])]);
  const [secret, setSecret] = useState("");
  const [localErrors, setLocalErrors] = useState<Record<string, string>>(EMPTY);

  /**
   * Local first. A message this tab produced describes what is in the field
   * *now*; a server message describes what was submitted, which the user may
   * already have corrected. Spreading the server's underneath means a stale one
   * is visible only while there is nothing fresher to say.
   */
  const shown = { ...errors, ...localErrors };

  const touch = useCallback(() => {
    setLocalErrors(EMPTY);
    onDirty?.();
  }, [onDirty]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const values: EndpointFormValues = { url: url.trim(), eventTypes, secret: secret.trim() };
    const schema = mode === "create" ? endpointCreateFormSchema : endpointEditFormSchema;
    const parsed = schema.safeParse(values);

    if (!parsed.success) {
      setLocalErrors(fieldErrorsFrom(parsed.error));
      return;
    }

    setLocalErrors(EMPTY);
    onSubmit(values);
  }

  return (
    <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-5">
      <Field
        label="Endpoint URL"
        required
        help={<SsrfHint />}
        error={shown.url}
        /**
         * A `warning`, not an `error`, and the difference is load-bearing: the
         * value is still submittable and the input is not marked `aria-invalid`,
         * because this app is guessing and the server is deciding. It only fires
         * on a host that is literally loopback or private — no DNS, no fetch.
         */
        warning={
          looksPrivate(url.trim())
            ? "That host is only reachable from inside your own network — Hookforge will most likely refuse it."
            : undefined
        }
      >
        {(control) => (
          <Input
            {...control}
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              touch();
            }}
            // `type="url"` would hand the browser its own validation bubble on
            // top of ours, in the browser's wording and in the browser's
            // position. `noValidate` on the form turns that off; the type is
            // left as text so the two can never disagree about what is invalid.
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://api.example.com/webhooks/hookforge"
            disabled={submitting}
            className="font-mono text-[13px]"
          />
        )}
      </Field>

      <Field
        label="Event types"
        required
        help="Hookforge delivers only the events an endpoint is subscribed to. Press Enter, comma or space to add one."
        error={shown.eventTypes}
      >
        {(control) => (
          <EventTypeSubscriptionEditor
            {...control}
            value={eventTypes}
            onChange={(next) => {
              setEventTypes(next);
              touch();
            }}
            disabled={submitting}
          />
        )}
      </Field>

      {mode === "create" ? (
        <Field
          label="Signing secret"
          help={`Leave blank and Hookforge generates one. ${MIN_SECRET_LENGTH}–${MAX_SECRET_LENGTH} characters if you bring your own — and you will see it exactly once, whichever you choose.`}
          error={shown.secret}
        >
          {(control) => (
            <Input
              {...control}
              value={secret}
              onChange={(event) => {
                setSecret(event.target.value);
                touch();
              }}
              // Not `type="password"`: this is a value the user is *providing*,
              // not one they are recalling, and masking it would hide their own
              // typo behind dots while offering their password manager a field
              // it has no business filling.
              autoComplete="off"
              spellCheck={false}
              placeholder="Optional"
              disabled={submitting}
              className="font-mono text-[13px]"
            />
          )}
        </Field>
      ) : null}

      {footer ?? (
        <div className="flex justify-end">
          <Button type="submit" loading={submitting}>
            {submitLabel ?? (mode === "create" ? "Create endpoint" : "Save changes")}
          </Button>
        </div>
      )}
    </form>
  );
}
