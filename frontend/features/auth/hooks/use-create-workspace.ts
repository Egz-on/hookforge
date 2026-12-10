"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { getAccessToken } from "@/lib/api/access-token";
import { getSessionVersion } from "@/lib/api/auth-refresh";
import { normalizeError } from "@/lib/api/errors";
import { createWorkspace } from "@/lib/api/workspaces";
import { roleFromString } from "@/lib/domain/capability";
import { decodeAccessToken, type WorkspaceSummary } from "@/lib/domain/session";

import { useCurrentWorkspace } from "../providers/workspace-provider";

import { ME_QUERY_KEY, type Me } from "./use-me";

export function useCreateWorkspace(onCreated: () => void) {
  const client = useQueryClient();
  const { setWorkspace } = useCurrentWorkspace();
  const mutation = useMutation({
    mutationFn: (name: string) => createWorkspace({ name }),
    onMutate: () => ({
      version: getSessionVersion(),
      userId: decodeAccessToken(getAccessToken() ?? "")?.userId,
    }),
    async onSuccess(created, _name, context) {
      const current = () =>
        context.version === getSessionVersion() &&
        context.userId !== undefined &&
        context.userId === decodeAccessToken(getAccessToken() ?? "")?.userId;
      if (!current()) return;
      const workspace: WorkspaceSummary = {
        id: created.workspace_id,
        name: created.name,
        role: roleFromString(created.role),
      };
      // A stale /me response must not overwrite the membership just created.
      await client.cancelQueries({ queryKey: ME_QUERY_KEY });
      if (!current()) return;
      client.setQueryData<Me>(ME_QUERY_KEY, (current) =>
        current
          ? {
              ...current,
              workspaces: [
                ...current.workspaces.filter((item) => item.id !== workspace.id),
                workspace,
              ],
            }
          : current,
      );
      setWorkspace(workspace.id);
      // Creation already succeeded. A failed identity refresh must not turn it
      // into a failed mutation that encourages creating the workspace twice.
      void client.invalidateQueries({ queryKey: ME_QUERY_KEY });
      onCreated();
    },
  });

  return {
    create: mutation.mutate,
    pending: mutation.isPending,
    error: mutation.error ? normalizeError(mutation.error).detail : null,
    reset: mutation.reset,
  };
}
