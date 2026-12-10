"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback } from "react";

import { deleteEndpoint } from "@/lib/api/endpoints";
import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { useToast } from "@/features/toast/hooks/use-toast";

import { endpointKeys } from "../keys";
import {
  restoreEndpoints,
  snapshotEndpoints,
  writeEndpoints,
  type EndpointListSnapshot,
} from "./endpoint-cache";

/**
 * Removing an endpoint, optimistically.
 *
 * The optimism is worth more here than anywhere else in the slice: a row that
 * lingers after a confirmed delete reads as a failed delete, and the user
 * presses the button again. It is also the mutation with the most to say when it
 * fails, which is why this one raises a toast on *both* paths — a row
 * reappearing with no explanation is indistinguishable from a bug.
 */

export interface UseDeleteEndpointOptions {
  /** Called once the server has confirmed it — a detail screen uses it to navigate away. */
  onDeleted?(): void;
}

export interface UseDeleteEndpointResult {
  remove(): void;
  isPending: boolean;
}

interface DeleteContext {
  snapshot: EndpointListSnapshot;
}

export function useDeleteEndpoint(
  id: string,
  { onDeleted }: UseDeleteEndpointOptions = {},
): UseDeleteEndpointResult {
  const client = useQueryClient();
  const toast = useToast();
  const showError = useErrorToast();

  const mutation = useMutation(
    workspaceMutation({
      mutationFn: () => deleteEndpoint(id),

      async onMutate(): Promise<DeleteContext> {
        const snapshot = await snapshotEndpoints(client);
        writeEndpoints(client, (current) => current.filter((endpoint) => endpoint.id !== id));
        return { snapshot };
      },

      onError(cause, _variables, context) {
        if (context) restoreEndpoints(client, context.snapshot);
        showError(cause, "Could not delete the endpoint");
      },

      onSuccess() {
        // Dropped rather than invalidated: there is nothing behind this key any
        // more, and an invalidation would send a `GET` for a resource we have just
        // been told is gone — a guaranteed 404, and a `not_found` error toast for
        // a delete that worked.
        client.removeQueries({ queryKey: endpointKeys.detail(id) });
        void client.invalidateQueries({ queryKey: endpointKeys.list() });

        toast({
          tone: "success",
          title: "Endpoint deleted",
          description: "Its deliveries stay in the history — only the destination is gone.",
        });

        onDeleted?.();
      },
    }),
  );

  const remove = useCallback(() => mutation.mutate(), [mutation]);

  return { remove, isPending: mutation.isPending };
}
