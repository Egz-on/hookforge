"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback } from "react";

import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { useToast } from "@/features/toast/hooks/use-toast";
import { deleteAlertRule } from "@/lib/api/alerts";

import { alertKeys } from "../keys";
import {
  ALERT_RULES_MUTATION_SCOPE,
  alertMutationErrorTitle,
  restoreAlertRules,
  snapshotAlertRules,
  writeAlertRules,
  type AlertRuleListSnapshot,
} from "./alert-rule-cache";

/**
 * Removing an alert rule, optimistically.
 *
 * A row that lingers after a confirmed delete reads as a failed delete, and
 * the user presses the button again — so the row goes immediately and comes
 * back with an explanation if the server refuses. Both paths raise a toast: a
 * row reappearing with no sentence beside it is indistinguishable from a bug.
 */

export interface UseDeleteAlertRuleOptions {
  /** Called once the server has confirmed it — the confirm dialog uses it to close. */
  onDeleted?(): void;
}

export interface UseDeleteAlertRuleResult {
  remove(): void;
  isPending: boolean;
}

interface DeleteContext {
  snapshot: AlertRuleListSnapshot;
}

export function useDeleteAlertRule(
  id: string,
  { onDeleted }: UseDeleteAlertRuleOptions = {},
): UseDeleteAlertRuleResult {
  const client = useQueryClient();
  const toast = useToast();
  const showError = useErrorToast();

  const mutation = useMutation(
    workspaceMutation({
      // Serialised with the other two — see ALERT_RULES_MUTATION_SCOPE.
      scope: ALERT_RULES_MUTATION_SCOPE,
      mutationFn: () => deleteAlertRule(id),

      async onMutate(): Promise<DeleteContext> {
        const snapshot = await snapshotAlertRules(client);
        writeAlertRules(client, (current) => current.filter((rule) => rule.id !== id));
        return { snapshot };
      },

      onError(cause, _variables, context) {
        if (context) restoreAlertRules(client, context.snapshot);
        showError(cause, alertMutationErrorTitle(cause, "Could not delete the alert rule"));
      },

      onSuccess() {
        // Dropped rather than invalidated: there is nothing behind this key any
        // more, and an invalidation would send a GET for a resource we have just
        // been told is gone — a guaranteed 404 toast for a delete that worked.
        client.removeQueries({ queryKey: alertKeys.rule(id) });
        void client.invalidateQueries({ queryKey: alertKeys.rules() });

        toast({
          tone: "success",
          title: "Alert rule deleted",
          description: "Its notifications stay in the ledger — only the rule stops firing.",
        });

        onDeleted?.();
      },
    }),
  );

  const remove = useCallback(() => mutation.mutate(), [mutation]);

  return { remove, isPending: mutation.isPending };
}
