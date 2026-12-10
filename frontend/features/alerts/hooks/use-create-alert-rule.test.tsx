import { screen, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AlertRuleFormValues } from "@/features/alerts/schemas";
import { server } from "@/mocks/node";
import { Harness, authenticateForTests } from "@/tests/harness";

import { useAlertRules } from "./use-alert-rules";
import { useCreateAlertRule } from "./use-create-alert-rule";

/**
 * The optimistic create and its two-layer refusals.
 *
 * The 422s below are the *real* MSW handlers, not overrides, because the
 * layering is the thing under test: pydantic bounds come back as a loc-list,
 * while a channel or destination the domain rejects arrives as an
 * exception-class code — and both must land on the field the form draws.
 * Only the admin-gate 403 is an override, since the mock backend has no roles.
 */

const VALID: AlertRuleFormValues = {
  channel: "email",
  destination: "alerts@example.com",
  endpointId: "",
  failureThreshold: "5",
  windowMinutes: "10",
};

beforeEach(authenticateForTests);

function renderCreate() {
  const onCreated = vi.fn();

  const view = renderHook(
    () => ({ create: useCreateAlertRule({ onCreated }), list: useAlertRules() }),
    { wrapper: Harness },
  );

  return { ...view, onCreated };
}

/** The list has to be warm before the optimistic write has anything to write into. */
async function withLoadedList() {
  const view = renderCreate();
  await waitFor(() => expect(view.result.current.list.isLoading).toBe(false));
  return view;
}

describe("useCreateAlertRule", () => {
  it("shows the new rule before the server has answered", async () => {
    const { result } = await withLoadedList();
    const before = result.current.list.rules.length;

    // The response is held open for the whole test, so the only thing that can
    // have produced the row below is the optimistic write.
    server.use(http.post("*/api/v1/alert-rules", () => new Promise<never>(() => undefined)));

    result.current.create.create(VALID);

    await waitFor(() => expect(result.current.list.rules.length).toBe(before + 1));
    // Newest first, which is where the server's own create puts it.
    expect(result.current.list.rules[0]?.destination).toBe(VALID.destination);
    expect(result.current.list.rules[0]?.isActive).toBe(true);
  });

  it("rolls back and lands the domain's destination code on the field", async () => {
    const { result } = await withLoadedList();
    const before = result.current.list.rules.map((rule) => rule.id);

    // "not-an-address" passes the pydantic string bounds (1–320) and fails the
    // *domain* check, so the 422 arrives as `InvalidAlertDestinationError` —
    // no loc-list, the field implied by the exception class.
    result.current.create.create({ ...VALID, destination: "not-an-address" });

    await waitFor(() => expect(result.current.create.fieldErrors.destination).toBeDefined());
    expect(result.current.create.fieldErrors.destination).toContain("valid email");
    // The snapshot is restored exactly — not merely "one shorter".
    expect(result.current.list.rules.map((rule) => rule.id)).toEqual(before);
  });

  it("lands the domain's channel code on the channel field", async () => {
    const { result } = await withLoadedList();

    result.current.create.create({ ...VALID, channel: "slack" });

    await waitFor(() => expect(result.current.create.fieldErrors.channel).toBeDefined());
    expect(result.current.create.fieldErrors.channel).toContain("Unsupported alert channel");
  });

  it("maps a pydantic loc-list 422 onto the camel-cased field the form knows", async () => {
    const { result } = await withLoadedList();

    // Overridden rather than provoked: the outbound schema in `lib/api`
    // enforces the same bounds, so a body the real handler would 422 never
    // leaves the client — this is the drift case, where the server's rule has
    // tightened past the one this bundle shipped with.
    server.use(
      http.post("*/api/v1/alert-rules", () =>
        HttpResponse.json(
          {
            detail: "body.failure_threshold: Input should be less than or equal to 100000",
            code: "ValidationError",
          },
          { status: 422 },
        ),
      ),
    );

    result.current.create.create(VALID);

    // `failure_threshold` → `failureThreshold`, the form's own name for it.
    await waitFor(() => expect(result.current.create.fieldErrors.failureThreshold).toBeDefined());
  });

  it("tells an operator below admin why the create was refused, and rolls back", async () => {
    const { result } = await withLoadedList();
    const before = result.current.list.rules.map((rule) => rule.id);

    server.use(
      http.post("*/api/v1/alert-rules", () =>
        HttpResponse.json({ detail: "Admin role required", code: "http_403" }, { status: 403 }),
      ),
    );

    result.current.create.create(VALID);

    await waitFor(() =>
      expect(screen.getByText("Only workspace admins can manage alert rules")).toBeInTheDocument(),
    );
    expect(result.current.list.rules.map((rule) => rule.id)).toEqual(before);
    expect(result.current.create.fieldErrors).toEqual({});
  });

  it("replaces the optimistic row with the server's, id and all", async () => {
    const { result, onCreated } = await withLoadedList();

    result.current.create.create(VALID);
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));

    const created = onCreated.mock.calls[0]![0] as { id: string };

    await waitFor(() => {
      const rules = result.current.list.rules;
      expect(rules.some((rule) => rule.id === created.id)).toBe(true);
      // Exactly one row for this destination: a temp row left beside the real
      // one is the classic optimistic-create bug, and it shows as a duplicate.
      expect(rules.filter((rule) => rule.destination === VALID.destination)).toHaveLength(1);
    });
  });
});
