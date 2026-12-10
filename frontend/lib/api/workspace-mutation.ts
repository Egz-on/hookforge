import type { MutationFunctionContext, UseMutationOptions } from "@tanstack/react-query";

import { assertWorkspaceVersion, getWorkspaceVersion } from "./active-workspace";

// TanStack retains one function context for each execution, while a mounted
// observer can replace its options during that execution. Keep the initiating
// generation on the execution rather than on the latest render's callbacks.
// A WeakMap preserves the caller's onMutate result and releases finished work.
const executionVersions = new WeakMap<MutationFunctionContext, number>();

/**
 * A mutation belongs to the workspace that rendered its controls. TanStack keeps
 * mutation callbacks alive after those controls unmount, so cancellation of query
 * requests alone cannot prevent an old success or rollback repopulating the cache.
 */
export function workspaceMutation<TData, TError = Error, TVariables = void, TContext = unknown>(
  options: UseMutationOptions<TData, TError, TVariables, TContext>,
): UseMutationOptions<TData, TError, TVariables, TContext> {
  const version = getWorkspaceVersion();
  const current = (context: MutationFunctionContext) =>
    executionVersions.get(context) === getWorkspaceVersion();
  return {
    ...options,
    mutationFn: (variables, context) => {
      const executionVersion = executionVersions.get(context);
      if (executionVersion === undefined)
        throw new Error("Workspace mutation was not initialized.");
      assertWorkspaceVersion(executionVersion);
      if (!options.mutationFn) throw new Error("Workspace mutation requires a function.");
      return options.mutationFn(variables, context);
    },
    onMutate: async (variables, context) => {
      executionVersions.set(context, version);
      assertWorkspaceVersion(version);
      const result = await options.onMutate?.(variables, context);
      assertWorkspaceVersion(version);
      return result as TContext;
    },
    onSuccess: (...args) => (current(args[3]) ? options.onSuccess?.(...args) : undefined),
    onError: (...args) => (current(args[3]) ? options.onError?.(...args) : undefined),
    onSettled: (...args) => (current(args[4]) ? options.onSettled?.(...args) : undefined),
  };
}
