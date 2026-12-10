import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { snapshotEndpoints, writeEndpoints } from "@/features/endpoints/hooks/endpoint-cache";
import { endpointKeys } from "@/features/endpoints/keys";

import {
  getActiveWorkspace,
  invalidateWorkspaceWork,
  resetActiveWorkspaceForTests,
  setActiveWorkspace,
} from "./active-workspace";
import { workspaceMutation } from "./workspace-mutation";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

let client: QueryClient;
const rowsKey = ["workspace-owned-rows"] as const;

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity } } });
  setActiveWorkspace("workspace-a");
  client.setQueryData(rowsKey, ["a-before"]);
});

afterEach(() => {
  client.clear();
  resetActiveWorkspaceForTests();
});

/** Exercise TanStack's actual retained mutation callbacks, not just the wrapper functions. */
function startMutation() {
  const response = deferred<string[]>();
  const started = deferred<void>();
  const settled = vi.fn();
  const success = vi.fn((rows: string[]) => client.setQueryData(rowsKey, rows));
  const rollback = vi.fn((_error: Error, _variables: void, before: string[] | undefined) => {
    client.setQueryData(rowsKey, before);
  });
  const mutation = client.getMutationCache().build(
    client,
    workspaceMutation({
      mutationFn: async () => {
        started.resolve();
        return response.promise;
      },
      onMutate: () => {
        const before = client.getQueryData<string[]>(rowsKey);
        client.setQueryData(rowsKey, ["a-optimistic"]);
        return before;
      },
      onSuccess: success,
      onError: rollback,
      onSettled: settled,
    }),
  );
  return {
    response,
    started: started.promise,
    promise: mutation.execute(),
    success,
    rollback,
    settled,
  };
}

describe("workspace mutation lifecycle", () => {
  it("keeps successful writes and callbacks for the unchanged workspace", async () => {
    const work = startMutation();
    await work.started;
    expect(client.getQueryData(rowsKey)).toEqual(["a-optimistic"]);
    work.response.resolve(["a-confirmed"]);
    await work.promise;

    expect(client.getQueryData(rowsKey)).toEqual(["a-confirmed"]);
    expect(work.success).toHaveBeenCalledOnce();
    expect(work.settled).toHaveBeenCalledOnce();
  });

  it("still rolls back a refused mutation in the unchanged workspace", async () => {
    const work = startMutation();
    await work.started;
    const finished = expect(work.promise).rejects.toThrow("refused");
    work.response.reject(new Error("refused"));
    await finished;

    expect(client.getQueryData(rowsKey)).toEqual(["a-before"]);
    expect(work.rollback).toHaveBeenCalledOnce();
    expect(work.settled).toHaveBeenCalledOnce();
  });

  it.each(["resolve", "reject"] as const)(
    "does not restore old rows or run UI callbacks when a late request %ss after switching",
    async (outcome) => {
      const work = startMutation();
      await work.started;
      setActiveWorkspace("workspace-b");
      client.removeQueries({ queryKey: rowsKey });
      client.setQueryData(rowsKey, ["b-current"]);
      const finished = work.promise.catch(() => undefined);
      if (outcome === "resolve") work.response.resolve(["a-confirmed"]);
      else work.response.reject(new Error("refused"));
      await finished;

      expect(client.getQueryData(rowsKey)).toEqual(["b-current"]);
      expect(work.success).not.toHaveBeenCalled();
      expect(work.rollback).not.toHaveBeenCalled();
      expect(work.settled).not.toHaveBeenCalled();
    },
  );

  it("does not accept an old response after leaving and returning to the same workspace", async () => {
    const work = startMutation();
    await work.started;
    setActiveWorkspace("workspace-b");
    setActiveWorkspace("workspace-a");
    client.setQueryData(rowsKey, ["a-fresh-fetch"]);
    work.response.resolve(["a-stale-response"]);
    await work.promise;

    expect(getActiveWorkspace()).toBe("workspace-a");
    expect(client.getQueryData(rowsKey)).toEqual(["a-fresh-fetch"]);
    expect(work.success).not.toHaveBeenCalled();
  });

  it("cannot repopulate cleared data after session invalidation even before workspace changes", async () => {
    const work = startMutation();
    await work.started;
    invalidateWorkspaceWork();
    client.clear();
    work.response.resolve(["a-secret"]);
    await work.promise;

    expect(getActiveWorkspace()).toBe("workspace-a");
    expect(client.getQueryData(rowsKey)).toBeUndefined();
    expect(work.success).not.toHaveBeenCalled();
  });

  it("refuses a queued action whose controls belong to an earlier workspace", async () => {
    const mutationFn = vi.fn(async () => "sent");
    const onMutate = vi.fn();
    const mutation = client
      .getMutationCache()
      .build(client, workspaceMutation({ mutationFn, onMutate }));
    setActiveWorkspace("workspace-b");

    await expect(mutation.execute(undefined)).rejects.toThrow("The active workspace changed.");
    expect(onMutate).not.toHaveBeenCalled();
    expect(mutationFn).not.toHaveBeenCalled();
  });

  it("refuses the request if the workspace changes while async onMutate waits", async () => {
    const waiting = deferred<void>();
    const release = deferred<void>();
    const mutationFn = vi.fn(async () => "sent");
    const mutation = client.getMutationCache().build(
      client,
      workspaceMutation({
        mutationFn,
        onMutate: async () => {
          waiting.resolve();
          await release.promise;
        },
      }),
    );
    const finished = expect(mutation.execute()).rejects.toThrow("The active workspace changed.");
    await waiting.promise;
    setActiveWorkspace("workspace-b");
    release.resolve();
    await finished;

    expect(mutationFn).not.toHaveBeenCalled();
  });

  it("does not write optimistic endpoint data if cancellation spans a workspace switch", async () => {
    const cancelling = deferred<void>();
    const release = deferred<void>();
    vi.spyOn(client, "cancelQueries").mockImplementation(async () => {
      cancelling.resolve();
      await release.promise;
    });
    const optimisticWrite = vi.fn();
    const mutationFn = vi.fn(async () => "sent");
    const mutation = client.getMutationCache().build(
      client,
      workspaceMutation({
        mutationFn,
        onMutate: async () => {
          await snapshotEndpoints(client);
          optimisticWrite();
          writeEndpoints(client, () => []);
        },
      }),
    );
    const finished = expect(mutation.execute()).rejects.toThrow("The active workspace changed.");
    await cancelling.promise;
    setActiveWorkspace("workspace-b");
    client.setQueryData(endpointKeys.list(), ["b-endpoint"]);
    release.resolve();
    await finished;

    expect(client.getQueryData(endpointKeys.list())).toEqual(["b-endpoint"]);
    expect(optimisticWrite).not.toHaveBeenCalled();
    expect(mutationFn).not.toHaveBeenCalled();
  });

  it("retains the initiating generation when a mounted observer receives new options", async () => {
    const response = deferred<string[]>();
    const started = deferred<void>();
    const options = () =>
      workspaceMutation({
        mutationFn: async () => {
          started.resolve();
          return response.promise;
        },
        onSuccess: (rows: string[]) => {
          client.setQueryData(rowsKey, rows);
        },
      });
    const observer = new MutationObserver(client, options());
    const pending = observer.mutate();
    await started.promise;
    setActiveWorkspace("workspace-b");
    client.setQueryData(rowsKey, ["b-current"]);
    // useMutation calls setOptions after each committed render. This must not
    // rebind a pending operation to the workspace of the later render.
    observer.setOptions(options());
    response.resolve(["a-stale-response"]);
    await pending;
    expect(client.getQueryData(rowsKey)).toEqual(["b-current"]);
  });
});
