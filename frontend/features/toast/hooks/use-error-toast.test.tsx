import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";

import { AppError } from "@/lib/api/errors";
import { SESSION_KEY_NAMESPACE } from "@/lib/domain/session";

import { ToastProvider } from "../providers/toast-provider";

import { describeError, useErrorToast } from "./use-error-toast";

function Thrower({ cause, fallbackTitle }: { cause: unknown; fallbackTitle?: string }) {
  const errorToast = useErrorToast();
  return (
    <button type="button" onClick={() => errorToast(cause, fallbackTitle)}>
      Fail
    </button>
  );
}

async function raise(cause: unknown, fallbackTitle?: string) {
  // A real client, not the app's provider: the hook reads `useQueryClient` for
  // the 403 identity refetch, and these tests also assert on that cache.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <Thrower cause={cause} fallbackTitle={fallbackTitle} />
      </ToastProvider>
    </QueryClientProvider>,
  );

  await userEvent.click(screen.getByRole("button", { name: "Fail" }));
  return { toast: screen.getByRole("listitem"), client };
}

describe("describeError", () => {
  it("turns a rate limit into an instruction with a number in it", () => {
    const description = describeError(
      new AppError("rate_limit", "Rate limit exceeded", { status: 429, retryAfterMs: 2400 }),
    );

    // Rounded up: 2.4s rounded down would send the user straight into a second 429.
    expect(description).toMatchObject({ tone: "info", description: "Try again in 3 seconds." });
  });

  it("falls back to advice when the server sent no Retry-After", () => {
    const description = describeError(new AppError("rate_limit", "Rate limit exceeded"));

    expect(description.description).toBe("Slow down for a moment, then try again.");
  });

  it("keeps the backend's own sentence for failures that are about this request", () => {
    const description = describeError(
      new AppError("conflict", "A workspace with that name already exists.", { status: 409 }),
    );

    expect(description).toEqual({
      tone: "error",
      title: "Something went wrong",
      description: "A workspace with that name already exists.",
    });
  });

  it("replaces the transport's wording for a network failure", () => {
    const description = describeError(new AppError("network", "fetch failed"));

    expect(description.description).not.toContain("fetch failed");
    expect(description.title).toBe("Connection lost");
  });
});

describe("useErrorToast", () => {
  // jsdom ships no pointer-capture API and Radix's swipe handler probes it.
  beforeAll(() => {
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.setPointerCapture ??= () => {};
    Element.prototype.releasePointerCapture ??= () => {};
  });

  it("describes anything that came out of a catch, not only an AppError", async () => {
    const { toast } = await raise("a string nobody expected to be thrown");

    expect(toast).toHaveTextContent("Something went wrong");
  });

  it("lets the caller name the action that failed", async () => {
    const { toast } = await raise(
      new AppError("server", "The service is having trouble."),
      "Sign-out failed",
    );

    expect(toast).toHaveTextContent("Sign-out failed");
    // The kind's own sentence survives as the description rather than being lost
    // to the caller's title.
    expect(toast).toHaveTextContent("The service is having trouble.");
  });

  /**
   * The stale-role race (faza6): a 403 usually means the caller's role changed
   * under an open tab, so the hook must refetch identity — and only identity.
   * Everything else in the cache is still about data the caller may well be
   * allowed to read.
   */
  it("invalidates the session namespace on a 403, and nothing else", async () => {
    const { toast, client } = await raise(
      new AppError("forbidden", "This action requires the 'admin' role or higher.", {
        status: 403,
        code: "InsufficientRoleError",
      }),
    );

    expect(toast).toHaveTextContent("Not permitted");
    expect(toast).toHaveTextContent("This action requires the 'admin' role or higher.");

    client.setQueryData([SESSION_KEY_NAMESPACE, "me"], { probe: true });
    client.setQueryData(["members", "list"], { probe: true });
    await userEvent.click(screen.getByRole("button", { name: "Fail" }));

    const isInvalidated = (key: readonly unknown[]) =>
      client.getQueryCache().find({ queryKey: key })?.state.isInvalidated ?? false;

    expect(isInvalidated([SESSION_KEY_NAMESPACE, "me"])).toBe(true);
    expect(isInvalidated(["members", "list"])).toBe(false);
  });

  it("leaves the session cache alone for every other failure kind", async () => {
    const { client } = await raise(new AppError("server", "The service is having trouble."));

    client.setQueryData([SESSION_KEY_NAMESPACE, "me"], { probe: true });
    await userEvent.click(screen.getByRole("button", { name: "Fail" }));

    expect(
      client.getQueryCache().find({ queryKey: [SESSION_KEY_NAMESPACE, "me"] })?.state.isInvalidated,
    ).toBe(false);
  });
});
