"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback, useState } from "react";

import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { createApiKey } from "@/lib/api/api-keys";
import { fieldErrorsOf } from "@/lib/api/errors";
import { toApiKeySecret } from "@/lib/domain/mappers";
import type { ApiKeySecret } from "@/lib/domain/types";

import { apiKeyKeys } from "../keys";

/**
 * Minting an API key — the second mutation in this app that hands back a
 * credential, and it keeps the discipline `use-create-endpoint` set.
 *
 * The 201's `raw_key` exists on exactly one response; every later read omits
 * it. So the secret is not state at all: it is a value that exists for the
 * length of one dialog, mapped to `ApiKeySecret` and handed to the caller —
 * and written *nowhere* this hook owns. Not `setQueryData`, not the list
 * cache: the cache is inspectable in devtools and serialisable by any future
 * persistence, so a key written there would outlive the dialog that showed it.
 * The row reaches the table through the list invalidation below, and the list
 * item never carries the key.
 *
 * Deliberately **not** optimistic, unlike the endpoint create: the server
 * mints both the id and the key, so there is nothing truthful to show before
 * the 201 — an optimistic row would be a key that does not exist yet, on a
 * screen whose whole subject is which keys exist.
 */

export interface CreateApiKeyInput {
  name: string;
  /** An ISO instant, or `null` for a key that never expires. */
  expiresAt: string | null;
}

export interface UseCreateApiKeyOptions {
  /**
   * Called with the 201's secret. Required rather than optional: a caller
   * that forgets it has silently thrown away the only copy of the key, and
   * there is no second chance to notice — every later read omits it.
   */
  onCreated(secret: ApiKeySecret): void;
}

export interface UseCreateApiKeyResult {
  create(input: CreateApiKeyInput): void;
  isPending: boolean;
  /** `name` / `expiresAt`, already camel-cased by `lib/api/errors`. */
  fieldErrors: Record<string, string>;
  /** Clears the field errors — the form calls it when the user edits. */
  clearErrors(): void;
}

export function useCreateApiKey({ onCreated }: UseCreateApiKeyOptions): UseCreateApiKeyResult {
  const client = useQueryClient();
  const showError = useErrorToast();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const mutation = useMutation(
    workspaceMutation({
      mutationFn: (input: CreateApiKeyInput) =>
        createApiKey({
          name: input.name,
          // Omitted rather than sent as `null` when the key never expires. Both
          // mean the same to the backend, and omitting is the one that cannot
          // be misread.
          ...(input.expiresAt === null ? null : { expires_at: input.expiresAt }),
        }).then(toApiKeySecret),

      onMutate() {
        setFieldErrors({});
      },

      onError(cause) {
        const fields = fieldErrorsOf(cause);
        setFieldErrors(fields);

        // A 422 is already on the field it is about; a banner repeating it
        // would be the same sentence twice. Anything else — a 403, a 500, a
        // dropped connection — has no field to land on and must be said out loud.
        if (Object.keys(fields).length === 0) showError(cause, "Could not create the API key");
      },

      onSuccess(secret) {
        // The invalidation is the only cache effect. The 201 body carries no
        // list-shaped remainder (`is_active`, `last_used_at`, `expires_at` are
        // absent), so the row arrives through the refetch — which also cannot
        // carry the key, because the list contract has no field for one.
        void client.invalidateQueries({ queryKey: apiKeyKeys.list() });

        onCreated(secret);
      },
    }),
  );

  const create = useCallback((input: CreateApiKeyInput) => mutation.mutate(input), [mutation]);
  const clearErrors = useCallback(() => setFieldErrors({}), []);

  return { create, isPending: mutation.isPending, fieldErrors, clearErrors };
}
