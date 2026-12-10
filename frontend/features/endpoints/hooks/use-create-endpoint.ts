"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback, useState } from "react";

import { createEndpoint } from "@/lib/api/endpoints";
import { toCreatedEndpoint } from "@/lib/domain/mappers";
import type { CreatedEndpoint, Endpoint } from "@/lib/domain/types";
import { fieldErrorsOf } from "@/lib/api/errors";
import { useErrorToast } from "@/features/toast/hooks/use-error-toast";

import { endpointKeys } from "../keys";
import {
  restoreEndpoints,
  snapshotEndpoints,
  writeEndpoints,
  type EndpointListSnapshot,
} from "./endpoint-cache";

/**
 * Registering an endpoint — the one mutation in this phase that hands back a
 * credential.
 *
 * Two things are happening at once and they are kept apart on purpose. The
 * *endpoint* is server state: it goes into the query cache optimistically and is
 * reconciled on the response. The *secret* is not state at all; it is a value
 * that exists for the length of one dialog, so it is returned to the caller and
 * never written anywhere this hook owns.
 */

export interface CreateEndpointInput {
  url: string;
  eventTypes: readonly string[];
  /** Blank means "let the server generate one", which is what omitting it does. */
  secret?: string | null;
}

export interface UseCreateEndpointOptions {
  /**
   * Called with the 201's secret. Required rather than optional: a caller that
   * forgets it has silently thrown away the only copy of a signing secret, and
   * there is no second chance to notice — every later read omits it.
   */
  onCreated(created: CreatedEndpoint): void;
}

export interface UseCreateEndpointResult {
  create(input: CreateEndpointInput): void;
  isPending: boolean;
  /** `url` / `eventTypes`, already camel-cased by `lib/api/errors`. */
  fieldErrors: Record<string, string>;
  /** Clears the field errors — the form calls it when the user edits. */
  clearErrors(): void;
}

interface CreateContext {
  snapshot: EndpointListSnapshot;
  temporaryId: string;
}

/**
 * The optimistic row.
 *
 * It is a plausible endpoint rather than a placeholder: `is_active` true and
 * `failure_count` zero are what the backend will actually create, so the row
 * does not visibly change when the real one replaces it. `createdAt` is the
 * local clock, which is the one field that can be a few milliseconds off — and
 * the only thing that renders it is a relative time, where it is invisible.
 *
 * There is no secret on it, and there cannot be: `Endpoint` has no such field.
 */
function optimisticEndpoint(id: string, input: CreateEndpointInput): Endpoint {
  return {
    id,
    url: input.url,
    eventTypes: [...input.eventTypes],
    isActive: true,
    failureCount: 0,
    createdAt: new Date(),
  };
}

export function useCreateEndpoint({
  onCreated,
}: UseCreateEndpointOptions): UseCreateEndpointResult {
  const client = useQueryClient();
  const showError = useErrorToast();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const mutation = useMutation(
    workspaceMutation({
      mutationFn: (input: CreateEndpointInput) =>
        createEndpoint({
          url: input.url,
          event_types: [...input.eventTypes],
          // Omitted rather than sent as `null` when blank. Both mean "generate
          // one" to the backend, and omitting is the one that cannot be misread.
          ...(input.secret ? { secret: input.secret } : null),
        }).then(toCreatedEndpoint),

      async onMutate(input): Promise<CreateContext> {
        setFieldErrors({});

        const snapshot = await snapshotEndpoints(client);
        // A real UUID rather than `temp-1`, so the optimistic row is a legal
        // `key` and a legal href for the moment it exists — a row the user can
        // click into and get a 404 on is worse than one they cannot click.
        const temporaryId = crypto.randomUUID();

        writeEndpoints(client, (current) => [optimisticEndpoint(temporaryId, input), ...current]);

        return { snapshot, temporaryId };
      },

      onError(cause, _input, context) {
        // Rollback first: the toast is what the user reads, and the cache being
        // wrong for the length of a render is what they would remember.
        if (context) restoreEndpoints(client, context.snapshot);

        const fields = fieldErrorsOf(cause);
        setFieldErrors(fields);

        // A 422 is already on the field it is about; a banner repeating it would
        // be the same sentence twice. Anything else — a 500, a dropped
        // connection — has no field to land on and must be said out loud.
        if (Object.keys(fields).length === 0) showError(cause, "Could not create the endpoint");
      },

      onSuccess(created, _input, context) {
        // The real row swaps in by id, so the list does not reorder under the
        // user between the optimistic write and the invalidation below.
        writeEndpoints(client, (current) =>
          current.map((endpoint) =>
            endpoint.id === context?.temporaryId ? created.endpoint : endpoint,
          ),
        );

        // The endpoint only. `created.secret` is handed to the caller and to
        // nothing else — the cache is inspectable in devtools and serialisable by
        // any future persistence, so a secret written here would outlive the
        // dialog that showed it. See faza3.md § *Secret one-time reveal*.
        client.setQueryData(endpointKeys.detail(created.endpoint.id), created.endpoint);
        void client.invalidateQueries({ queryKey: endpointKeys.list() });

        onCreated(created);
      },
    }),
  );

  const create = useCallback((input: CreateEndpointInput) => mutation.mutate(input), [mutation]);
  const clearErrors = useCallback(() => setFieldErrors({}), []);

  return { create, isPending: mutation.isPending, fieldErrors, clearErrors };
}
