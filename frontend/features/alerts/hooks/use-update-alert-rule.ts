"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback, useState } from "react";

import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { updateAlertRule } from "@/lib/api/alerts";
import { fieldErrorsOf } from "@/lib/api/errors";
import { toAlertRule } from "@/lib/domain/mappers";
import type { AlertRule } from "@/lib/domain/types";

import { alertKeys } from "../keys";
import type { AlertRuleUpdateBody } from "../schemas";
import {
  ALERT_RULES_MUTATION_SCOPE,
  alertMutationErrorTitle,
  restoreAlertRules,
  snapshotAlertRules,
  writeAlertRules,
  type AlertRuleListSnapshot,
} from "./alert-rule-cache";

/**
 * A partial update, optimistic and rolled back on refusal.
 *
 * The id travels with the *call*, not with the hook — a deliberate divergence
 * from `useUpdateEndpoint(id)`. A fixed-id hook fits a detail screen; the
 * alerts screen pauses and resumes arbitrary rows from a list, and a hook per
 * row would mean hooks inside the presentational table. `pendingId` is the
 * other half of the same decision: it is how the one row that asked shows the
 * wait while its neighbours stay quiet.
 *
 * The patch is the wire-shaped `AlertRuleUpdateBody` from `../schemas` rather
 * than a camel-cased twin: both callers (the edit form via `toUpdateDto`, the
 * row toggle) already produce that spelling, so a second shape would be two
 * mappings for zero insulation. Absent keys mean "leave it alone" — never
 * `null`, which a future contract revision could reinterpret as "clear it".
 *
 * There is no detail cache to keep in step: the alerts page works entirely off
 * the list, and `alertKeys.rule(id)` holds nothing to patch.
 */

export interface UseUpdateAlertRuleOptions {
  /** Called after the server has confirmed it — the edit dialog uses it to close. */
  onUpdated?(rule: AlertRule): void;
}

export interface UseUpdateAlertRuleResult {
  update(id: string, patch: AlertRuleUpdateBody): void;
  isPending: boolean;
  /** The rule the in-flight update is about, so only that row shows a spinner. */
  pendingId: string | null;
  fieldErrors: Record<string, string>;
  clearErrors(): void;
}

interface UpdateInput {
  id: string;
  patch: AlertRuleUpdateBody;
}

interface UpdateContext {
  snapshot: AlertRuleListSnapshot;
}

/** The same patch, applied to the view-model the cache is holding. */
function applyPatch(rule: AlertRule, patch: AlertRuleUpdateBody): AlertRule {
  return {
    ...rule,
    ...(patch.channel === undefined ? null : { channel: patch.channel }),
    ...(patch.destination === undefined ? null : { destination: patch.destination }),
    ...(patch.failure_threshold === undefined
      ? null
      : { failureThreshold: patch.failure_threshold }),
    ...(patch.window_minutes === undefined ? null : { windowMinutes: patch.window_minutes }),
    ...(patch.is_active === undefined ? null : { isActive: patch.is_active }),
  };
}

export function useUpdateAlertRule({
  onUpdated,
}: UseUpdateAlertRuleOptions = {}): UseUpdateAlertRuleResult {
  const client = useQueryClient();
  const showError = useErrorToast();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const mutation = useMutation(
    workspaceMutation({
      // Serialised with the other two — see ALERT_RULES_MUTATION_SCOPE.
      scope: ALERT_RULES_MUTATION_SCOPE,
      mutationFn: ({ id, patch }: UpdateInput) => updateAlertRule(id, patch).then(toAlertRule),

      async onMutate({ id, patch }): Promise<UpdateContext> {
        setFieldErrors({});

        const snapshot = await snapshotAlertRules(client);

        writeAlertRules(client, (current) =>
          current.map((rule) => (rule.id === id ? applyPatch(rule, patch) : rule)),
        );

        return { snapshot };
      },

      onError(cause, _input, context) {
        if (context) restoreAlertRules(client, context.snapshot);

        const fields = fieldErrorsOf(cause);
        setFieldErrors(fields);
        if (Object.keys(fields).length === 0) {
          showError(cause, alertMutationErrorTitle(cause, "Could not save the alert rule"));
        }
      },

      onSuccess(rule, { id }) {
        writeAlertRules(client, (current) => current.map((row) => (row.id === id ? rule : row)));

        void client.invalidateQueries({ queryKey: alertKeys.rules() });

        onUpdated?.(rule);
      },
    }),
  );

  const update = useCallback(
    (id: string, patch: AlertRuleUpdateBody) => mutation.mutate({ id, patch }),
    [mutation],
  );
  const clearErrors = useCallback(() => setFieldErrors({}), []);

  return {
    update,
    isPending: mutation.isPending,
    pendingId: mutation.isPending ? (mutation.variables?.id ?? null) : null,
    fieldErrors,
    clearErrors,
  };
}
