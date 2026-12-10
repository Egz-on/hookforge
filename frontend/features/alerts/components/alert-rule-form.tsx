"use client";

import { useCallback, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { Endpoint } from "@/lib/domain/types";
import {
  MAX_FAILURE_THRESHOLD,
  MAX_WINDOW_MINUTES,
  MIN_FAILURE_THRESHOLD,
  MIN_WINDOW_MINUTES,
} from "@/lib/contract-limits";
import { fieldErrorsFrom } from "@/lib/utils/field-errors";

import { ALERT_CHANNELS, alertRuleFormSchema, type AlertRuleFormValues } from "../schemas";

/**
 * Creating and editing an alert rule, in one form.
 *
 * Two modes rather than two components, because the difference is exactly one
 * field: the endpoint scope exists only at create time — the contract forbids
 * re-scoping a rule (`endpoint_id` on a PATCH is a 422), so the edit form
 * shows the scope disabled rather than hiding it. Disabled, not absent: an
 * operator editing a rule needs to *see* what it watches precisely because
 * they cannot change it.
 *
 * It owns its draft and nothing else. Submitting is the caller's business —
 * the form does not know whether it is talking to a mutation, and it never
 * sees an error type. `errors` arrives as a plain `field → message` map, the
 * same shape whether it came from Zod in this tab or from a 422 a round-trip
 * later, so there is one rendering path instead of two.
 */

export type AlertRuleFormMode = "create" | "edit";

export interface AlertRuleFormProps {
  mode: AlertRuleFormMode;
  initial?: AlertRuleFormValues;
  /** The scope options. The form only reads ids and URLs; it never fetches. */
  endpoints: readonly Endpoint[];
  /** Server-side field errors — merged under this form's own, which are fresher. */
  errors?: Record<string, string>;
  /** Called on any edit, so a stale server error stops contradicting the field. */
  onDirty?(): void;
  onSubmit(values: AlertRuleFormValues): void;
  submitting?: boolean;
  formId?: string;
  footer?: ReactNode;
}

const EMPTY: Record<string, string> = {};

/** The select's human labels; the wire keeps the lowercase word. */
const CHANNEL_LABEL: Record<string, string> = { email: "Email" };

export function AlertRuleForm({
  mode,
  initial,
  endpoints,
  errors = EMPTY,
  onDirty,
  onSubmit,
  submitting = false,
  formId,
  footer,
}: AlertRuleFormProps) {
  const [channel, setChannel] = useState(initial?.channel ?? ALERT_CHANNELS[0]);
  const [destination, setDestination] = useState(initial?.destination ?? "");
  const [endpointId, setEndpointId] = useState(initial?.endpointId ?? "");
  const [failureThreshold, setFailureThreshold] = useState(initial?.failureThreshold ?? "");
  const [windowMinutes, setWindowMinutes] = useState(initial?.windowMinutes ?? "");
  const [localErrors, setLocalErrors] = useState<Record<string, string>>(EMPTY);

  /**
   * Local first. A message this tab produced describes what is in the field
   * *now*; a server message describes what was submitted, which the user may
   * already have corrected. Spreading the server's underneath means a stale
   * one is visible only while there is nothing fresher to say.
   */
  const shown = { ...errors, ...localErrors };

  const touch = useCallback(() => {
    setLocalErrors(EMPTY);
    onDirty?.();
  }, [onDirty]);

  /**
   * A rule can be scoped to an endpoint that has since been deleted, and the
   * edit dialog still has to show *something* for it — a native select with a
   * value none of its options carry silently displays the first option, which
   * would claim the rule watches every endpoint. The raw id is the honest
   * fallback.
   */
  const scopeKnown = endpointId === "" || endpoints.some((endpoint) => endpoint.id === endpointId);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const values: AlertRuleFormValues = {
      channel,
      destination: destination.trim(),
      endpointId,
      failureThreshold: failureThreshold.trim(),
      windowMinutes: windowMinutes.trim(),
    };
    const parsed = alertRuleFormSchema.safeParse(values);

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
        label="Channel"
        required
        /**
         * A one-option select looks like ceremony, but it is the honest
         * control: the wire accepts a free string and the *domain* decides
         * which channels exist — today only email. A select constrained to the
         * domain's list cannot produce the `InvalidAlertChannelError` a free
         * text field would invite, and the day the backend learns another
         * channel this dropdown grows an option with no layout change.
         */
        help="Email is the only channel the engine can send on today."
        error={shown.channel}
      >
        {(control) => (
          <Select
            {...control}
            value={channel}
            onChange={(event) => {
              setChannel(event.target.value);
              touch();
            }}
            disabled={submitting}
          >
            {ALERT_CHANNELS.map((option) => (
              <option key={option} value={option}>
                {CHANNEL_LABEL[option] ?? option}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field
        label="Destination"
        required
        help="Where the alert lands when this rule fires."
        error={shown.destination}
      >
        {(control) => (
          <Input
            {...control}
            value={destination}
            onChange={(event) => {
              setDestination(event.target.value);
              touch();
            }}
            // `noValidate` on the form keeps the browser's own bubble out of
            // it; the type still buys the email keyboard on a phone.
            type="email"
            inputMode="email"
            autoComplete="off"
            spellCheck={false}
            placeholder="ops@example.com"
            disabled={submitting}
          />
        )}
      </Field>

      <Field
        label="Endpoint"
        help={
          mode === "edit"
            ? "Scope is set when a rule is created."
            : "Watch one endpoint, or leave it watching every endpoint in the workspace."
        }
        error={shown.endpointId}
      >
        {(control) => (
          <Select
            {...control}
            value={endpointId}
            onChange={(event) => {
              setEndpointId(event.target.value);
              touch();
            }}
            // The contract forbids re-scoping (`endpoint_id` is create-only),
            // so in edit mode the select shows the scope without offering it.
            disabled={mode === "edit" || submitting}
          >
            <option value="">Every endpoint</option>
            {endpoints.map((endpoint) => (
              <option key={endpoint.id} value={endpoint.id}>
                {endpoint.url}
              </option>
            ))}
            {scopeKnown ? null : <option value={endpointId}>{endpointId}</option>}
          </Select>
        )}
      </Field>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field
          label="Failure threshold"
          required
          help="Fire after this many failures inside the window."
          error={shown.failureThreshold}
        >
          {(control) => (
            <Input
              {...control}
              value={failureThreshold}
              onChange={(event) => {
                setFailureThreshold(event.target.value);
                touch();
              }}
              type="number"
              inputMode="numeric"
              min={MIN_FAILURE_THRESHOLD}
              max={MAX_FAILURE_THRESHOLD}
              placeholder="5"
              disabled={submitting}
            />
          )}
        </Field>

        <Field
          label="Window minutes"
          required
          help="The rolling window those failures are counted in."
          error={shown.windowMinutes}
        >
          {(control) => (
            <Input
              {...control}
              value={windowMinutes}
              onChange={(event) => {
                setWindowMinutes(event.target.value);
                touch();
              }}
              type="number"
              inputMode="numeric"
              min={MIN_WINDOW_MINUTES}
              max={MAX_WINDOW_MINUTES}
              placeholder="10"
              disabled={submitting}
            />
          )}
        </Field>
      </div>

      {footer ?? (
        <div className="flex justify-end">
          <Button type="submit" loading={submitting}>
            {mode === "create" ? "Create rule" : "Save changes"}
          </Button>
        </div>
      )}
    </form>
  );
}
