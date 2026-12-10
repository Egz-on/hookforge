"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback } from "react";

import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { useToast } from "@/features/toast/hooks/use-toast";
import { revokeApiKey } from "@/lib/api/api-keys";

import { apiKeyKeys } from "../keys";
import {
  restoreApiKeys,
  snapshotApiKeys,
  writeApiKeys,
  type ApiKeyListSnapshot,
} from "./api-keys-cache";

/**
 * Revoking a key, optimistically — and the optimism is a *flip*, not a
 * removal. The backend soft-revokes: `is_active` goes false and the row stays
 * listed as the durable record of what existed, so the cache does exactly
 * that. Filtering the row out would show a delete the server never performed,
 * and the next refetch would resurrect it — a key flickering back into a list
 * reads as a failed revocation, which is the one impression this screen must
 * never give.
 *
 * The id travels with the *call*, not the hook — the list-scoped shape
 * `use-update-alert-rule` established. The table is a list of rows and the
 * confirm dialog picks its subject at click time; a hook per row would mean
 * hooks inside the presentational table. `pendingId` is the other half of the
 * same decision: only the row that asked shows the wait.
 */

export interface UseRevokeApiKeyOptions {
  /** Called once the server has confirmed it — the confirm dialog uses it to close. */
  onRevoked?(): void;
}

export interface UseRevokeApiKeyResult {
  revoke(id: string): void;
  isPending: boolean;
  /** The key the in-flight revoke is about, so only that row shows a spinner. */
  pendingId: string | null;
}

interface RevokeContext {
  snapshot: ApiKeyListSnapshot;
}

export function useRevokeApiKey({ onRevoked }: UseRevokeApiKeyOptions = {}): UseRevokeApiKeyResult {
  const client = useQueryClient();
  const toast = useToast();
  const showError = useErrorToast();

  const mutation = useMutation(
    workspaceMutation({
      mutationFn: (id: string) => revokeApiKey(id),

      async onMutate(id): Promise<RevokeContext> {
        const snapshot = await snapshotApiKeys(client);

        writeApiKeys(client, (current) =>
          current.map((key) => (key.id === id ? { ...key, isActive: false } : key)),
        );

        return { snapshot };
      },

      onError(cause, _id, context) {
        // Rollback first, then the toast: the toast is what the user reads, and
        // a row staying revoked after a refused revocation is what they would
        // remember.
        if (context) restoreApiKeys(client, context.snapshot);
        showError(cause, "Could not revoke the API key");
      },

      onSuccess() {
        // Invalidated rather than trusted: the flip above matches what the
        // server did, but the refetch is what makes `last_used_at` and any
        // neighbour rows current too.
        void client.invalidateQueries({ queryKey: apiKeyKeys.list() });

        toast({
          tone: "success",
          title: "API key revoked",
          description: "Requests using it fail from now on. The row stays as a record.",
        });

        onRevoked?.();
      },
    }),
  );

  const revoke = useCallback((id: string) => mutation.mutate(id), [mutation]);

  return {
    revoke,
    isPending: mutation.isPending,
    pendingId: mutation.isPending ? (mutation.variables ?? null) : null,
  };
}
