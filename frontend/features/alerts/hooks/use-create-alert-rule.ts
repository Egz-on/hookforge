"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback, useState } from "react";

import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { createAlertRule } from "@/lib/api/alerts";
import { fieldErrorsOf } from "@/lib/api/errors";
import { toAlertRule } from "@/lib/domain/mappers";
import type { AlertRule } from "@/lib/domain/types";

import { alertKeys } from "../keys";
import { toCreateDto, type AlertRuleFormValues } from "../schemas";
import {
  ALERT_RULES_MUTATION_SCOPE,
  alertMutationErrorTitle,
  restoreAlertRules,
  snapshotAlertRules,
  writeAlertRules,
  type AlertRuleListSnapshot,
} from "./alert-rule-cache";

/**
 * Creating an alert rule, optimistically.
 *
 * Safe to be optimistic for the same reason endpoints are: rules are
 * user-owned and low-contention, and the worst case is a row that vanishes
 * with its refusal on the field it is about. The refusals are layered like the
 * backend's own validation — pydantic bounds come back as a loc-list 422,
 * while a channel or destination the *domain* rejects arrives as an
 * exception-class code (`InvalidAlertChannelError`) that `fieldErrorsOf` maps
 * onto the same field the form draws.
 */

export interface UseCreateAlertRuleOptions {
  /** Called after the server has confirmed it — the dialog uses it to close. */
  onCreated?(rule: AlertRule): void;
}

export interface UseCreateAlertRuleResult {
  create(values: AlertRuleFormValues): void;
  isPending: boolean;
  /** `channel` / `destination` / `failureThreshold` / …, camel-cased by `lib/api/errors`. */
  fieldErrors: Record<string, string>;
  /** Clears the field errors — the form calls it when the user edits. */
  clearErrors(): void;
}

interface CreateContext {
  snapshot: AlertRuleListSnapshot;
  temporaryId: string;
}

/**
 * The optimistic row is a plausible rule rather than a placeholder: the
 * backend creates every rule active (`is_active: true` is not a client
 * choice), so the row does not visibly change when the real one replaces it.
 * `createdAt` is the local clock — the one field that can be milliseconds off,
 * and the only thing rendering it is a relative time, where that is invisible.
 */
function optimisticRule(id: string, values: AlertRuleFormValues): AlertRule {
  const body = toCreateDto(values);
  return {
    id,
    endpointId: body.endpoint_id,
    failureThreshold: body.failure_threshold,
    windowMinutes: body.window_minutes,
    channel: body.channel,
    destination: body.destination,
    isActive: true,
    createdAt: new Date(),
  };
}

export function useCreateAlertRule({
  onCreated,
}: UseCreateAlertRuleOptions = {}): UseCreateAlertRuleResult {
  const client = useQueryClient();
  const showError = useErrorToast();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const mutation = useMutation(
    workspaceMutation({
      // Serialised with the other two — see ALERT_RULES_MUTATION_SCOPE.
      scope: ALERT_RULES_MUTATION_SCOPE,
      mutationFn: (values: AlertRuleFormValues) =>
        createAlertRule(toCreateDto(values)).then(toAlertRule),

      async onMutate(values): Promise<CreateContext> {
        setFieldErrors({});

        const snapshot = await snapshotAlertRules(client);
        // A real UUID rather than `temp-1`, so the optimistic row is a legal
        // `key` for the moment it exists.
        const temporaryId = crypto.randomUUID();

        // Prepended, because that is where the server's own create puts it —
        // the store returns newest first.
        writeAlertRules(client, (current) => [optimisticRule(temporaryId, values), ...current]);

        return { snapshot, temporaryId };
      },

      onError(cause, _values, context) {
        // Rollback first: the message is what the user reads, and the cache
        // being wrong for the length of a render is what they would remember.
        if (context) restoreAlertRules(client, context.snapshot);

        const fields = fieldErrorsOf(cause);
        setFieldErrors(fields);

        // A 422 is already on the field it is about; a banner repeating it would
        // be the same sentence twice. The admin-gate 403 and everything else have
        // no field to land on and must be said out loud.
        if (Object.keys(fields).length === 0) {
          showError(cause, alertMutationErrorTitle(cause, "Could not create the alert rule"));
        }
      },

      onSuccess(rule, _values, context) {
        // The real row swaps in by id, so the list does not reorder under the
        // user between the optimistic write and the invalidation below.
        writeAlertRules(client, (current) =>
          current.map((row) => (row.id === context?.temporaryId ? rule : row)),
        );

        void client.invalidateQueries({ queryKey: alertKeys.rules() });

        onCreated?.(rule);
      },
    }),
  );

  const create = useCallback((values: AlertRuleFormValues) => mutation.mutate(values), [mutation]);
  const clearErrors = useCallback(() => setFieldErrors({}), []);

  return { create, isPending: mutation.isPending, fieldErrors, clearErrors };
}
