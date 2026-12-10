"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback, useState } from "react";

import { getWorkspaceVersion, assertWorkspaceVersion } from "@/lib/api/active-workspace";
import { updateEndpoint } from "@/lib/api/endpoints";
import { fieldErrorsOf } from "@/lib/api/errors";
import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { toEndpoint } from "@/lib/domain/mappers";
import type { Endpoint } from "@/lib/domain/types";

import { endpointKeys } from "../keys";
import {
  restoreEndpoints,
  snapshotEndpoints,
  writeEndpoints,
  type EndpointListSnapshot,
} from "./endpoint-cache";

/**
 * A partial update, optimistic and rolled back on refusal.
 *
 * Safe to be optimistic because endpoints are user-owned and low-contention: the
 * person editing one is almost always the only person editing it, and the worst
 * case is a row that reverts. Deliveries get none of this — the engine owns
 * their truth, so an optimistic delivery would fabricate state we do not control.
 */

export interface EndpointPatch {
  url?: string;
  eventTypes?: readonly string[];
  isActive?: boolean;
}

export interface UseUpdateEndpointOptions {
  /** Called after the server has confirmed it — a form uses it to close. */
  onUpdated?(endpoint: Endpoint): void;
}

export interface UseUpdateEndpointResult {
  update(patch: EndpointPatch): void;
  isPending: boolean;
  fieldErrors: Record<string, string>;
  clearErrors(): void;
}

interface UpdateContext {
  snapshot: EndpointListSnapshot;
  previousDetail: Endpoint | undefined;
}

/**
 * Only the keys the caller actually set.
 *
 * `EndpointUpdate` is a patch, so an explicit `undefined` and a missing key are
 * the same thing to `JSON.stringify` — but `null` is not: it would serialise,
 * and while FastAPI reads it as "not provided" here, spelling "leave it alone"
 * as `null` is one contract revision away from meaning "clear it".
 */
function toPatchBody(patch: EndpointPatch) {
  return {
    ...(patch.url === undefined ? null : { url: patch.url }),
    ...(patch.eventTypes === undefined ? null : { event_types: [...patch.eventTypes] }),
    ...(patch.isActive === undefined ? null : { is_active: patch.isActive }),
  };
}

/** The same patch, applied to the view-model the cache is holding. */
function applyPatch(endpoint: Endpoint, patch: EndpointPatch): Endpoint {
  return {
    ...endpoint,
    ...(patch.url === undefined ? null : { url: patch.url }),
    ...(patch.eventTypes === undefined ? null : { eventTypes: [...patch.eventTypes] }),
    ...(patch.isActive === undefined ? null : { isActive: patch.isActive }),
  };
}

export function useUpdateEndpoint(
  id: string,
  { onUpdated }: UseUpdateEndpointOptions = {},
): UseUpdateEndpointResult {
  const client = useQueryClient();
  const showError = useErrorToast();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const mutation = useMutation(
    workspaceMutation({
      mutationFn: (patch: EndpointPatch) => updateEndpoint(id, toPatchBody(patch)).then(toEndpoint),

      async onMutate(patch): Promise<UpdateContext> {
        const version = getWorkspaceVersion();
        setFieldErrors({});

        const snapshot = await snapshotEndpoints(client);

        // The detail query is cancelled and snapshotted too. Editing usually
        // happens *on* the detail screen, so leaving it out would mean the row in
        // the list updated instantly while the header above it did not.
        await client.cancelQueries({ queryKey: endpointKeys.detail(id) });
        assertWorkspaceVersion(version);
        const previousDetail = client.getQueryData<Endpoint>(endpointKeys.detail(id));

        writeEndpoints(client, (current) =>
          current.map((endpoint) => (endpoint.id === id ? applyPatch(endpoint, patch) : endpoint)),
        );

        if (previousDetail) {
          client.setQueryData(endpointKeys.detail(id), applyPatch(previousDetail, patch));
        }

        return { snapshot, previousDetail };
      },

      onError(cause, _patch, context) {
        if (context) {
          restoreEndpoints(client, context.snapshot);
          client.setQueryData(endpointKeys.detail(id), context.previousDetail);
        }

        const fields = fieldErrorsOf(cause);
        setFieldErrors(fields);
        if (Object.keys(fields).length === 0) showError(cause, "Could not save the endpoint");
      },

      onSuccess(endpoint) {
        client.setQueryData(endpointKeys.detail(id), endpoint);
        writeEndpoints(client, (current) => current.map((row) => (row.id === id ? endpoint : row)));

        // Both, because the two are separate cache entries and the row the user is
        // not looking at is the one that goes stale unnoticed.
        void client.invalidateQueries({ queryKey: endpointKeys.list() });
        void client.invalidateQueries({ queryKey: endpointKeys.detail(id) });

        onUpdated?.(endpoint);
      },
    }),
  );

  const update = useCallback((patch: EndpointPatch) => mutation.mutate(patch), [mutation]);
  const clearErrors = useCallback(() => setFieldErrors({}), []);

  return { update, isPending: mutation.isPending, fieldErrors, clearErrors };
}
