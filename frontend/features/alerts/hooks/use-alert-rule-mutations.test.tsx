import { screen, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import { alertKeys } from "@/features/alerts/keys";
import { ALERT_RULE_IDS } from "@/mocks/fixtures/alert-rules";
import { server } from "@/mocks/node";
import { Harness, authenticateForTests, harnessClient } from "@/tests/harness";

import { useAlertRules } from "./use-alert-rules";
import { useDeleteAlertRule } from "./use-delete-alert-rule";
import { useUpdateAlertRule } from "./use-update-alert-rule";

/**
 * Update and delete — the two optimistic mutations whose failure path is the
 * point. Alert rules are user-owned and low-contention, so optimism is safe;
 * the price is that a refusal has to put the row back exactly as it was.
 */

const ID = ALERT_RULE_IDS.opsFailures;

beforeEach(authenticateForTests);

async function withUpdate() {
  const view = renderHook(() => ({ update: useUpdateAlertRule(), list: useAlertRules() }), {
    wrapper: Harness,
  });
  await waitFor(() => expect(view.result.current.list.isLoading).toBe(false));
  return view;
}

async function withDelete() {
  const view = renderHook(() => ({ remove: useDeleteAlertRule(ID), list: useAlertRules() }), {
    wrapper: Harness,
  });
  await waitFor(() => expect(view.result.current.list.isLoading).toBe(false));
  return view;
}

describe("useUpdateAlertRule", () => {
  it("pauses the rule optimistically and names it in pendingId", async () => {
    const { result } = await withUpdate();

    // Held open, so the flipped flag below can only be the optimistic write.
    server.use(http.patch("*/api/v1/alert-rules/:id", () => new Promise<never>(() => undefined)));

    result.current.update.update(ID, { is_active: false });

    await waitFor(() =>
      expect(result.current.list.rules.find((rule) => rule.id === ID)?.isActive).toBe(false),
    );
    // The one row that asked shows the wait; its neighbours stay quiet.
    expect(result.current.update.pendingId).toBe(ID);
  });

  it("persists the toggle through the real handler and keeps the row's position", async () => {
    const { result } = await withUpdate();
    const positionBefore = result.current.list.rules.findIndex((rule) => rule.id === ID);

    result.current.update.update(ID, { is_active: false });

    await waitFor(() => expect(result.current.update.isPending).toBe(false));
    await waitFor(() =>
      expect(result.current.list.rules.find((rule) => rule.id === ID)?.isActive).toBe(false),
    );
    expect(result.current.list.rules.findIndex((rule) => rule.id === ID)).toBe(positionBefore);
    expect(result.current.update.pendingId).toBeNull();
  });

  it("sends only the keys the caller set", async () => {
    let sent: unknown = null;
    server.use(
      http.patch("*/api/v1/alert-rules/:id", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({
          id: ID,
          endpoint_id: null,
          failure_threshold: 5,
          window_minutes: 10,
          channel: "email",
          destination: "ops@example.com",
          is_active: false,
          created_at: "2026-07-10T09:00:00.000Z",
        });
      }),
    );

    const { result } = await withUpdate();
    result.current.update.update(ID, { is_active: false });

    await waitFor(() => expect(sent).not.toBeNull());
    // "Leave it alone" is spelled as an absent key — the one spelling a future
    // contract revision cannot reinterpret as "clear it".
    expect(sent).toEqual({ is_active: false });
  });

  it("restores the row when the domain refuses, with the code on the field", async () => {
    const { result } = await withUpdate();
    const before = result.current.list.rules.find((rule) => rule.id === ID)!;

    // The *real* handler: a non-email channel passes the pydantic strings and
    // fails the domain check, arriving as `InvalidAlertChannelError`.
    result.current.update.update(ID, { channel: "slack" });

    await waitFor(() => expect(result.current.update.fieldErrors.channel).toBeDefined());
    expect(result.current.list.rules.find((rule) => rule.id === ID)).toEqual(before);
  });

  it("tells an operator below admin why the save was refused", async () => {
    const { result } = await withUpdate();

    server.use(
      http.patch("*/api/v1/alert-rules/:id", () =>
        HttpResponse.json({ detail: "Admin role required", code: "http_403" }, { status: 403 }),
      ),
    );

    result.current.update.update(ID, { is_active: false });

    await waitFor(() =>
      expect(screen.getByText("Only workspace admins can manage alert rules")).toBeInTheDocument(),
    );
    expect(result.current.list.rules.find((rule) => rule.id === ID)?.isActive).toBe(true);
  });
});

describe("useDeleteAlertRule", () => {
  it("removes the row immediately, drops its detail entry and says so", async () => {
    const { result } = await withDelete();
    harnessClient().setQueryData(alertKeys.rule(ID), { id: ID });

    result.current.remove.remove();

    await waitFor(() =>
      expect(result.current.list.rules.some((rule) => rule.id === ID)).toBe(false),
    );

    // Removed rather than invalidated: an invalidation would GET a resource we
    // have just been told is gone, and its 404 would toast about a delete that
    // worked.
    await waitFor(() => expect(harnessClient().getQueryData(alertKeys.rule(ID))).toBeUndefined());
    expect(screen.getByText("Alert rule deleted")).toBeInTheDocument();
  });

  it("puts the row back when the delete is refused", async () => {
    const { result } = await withDelete();
    const before = result.current.list.rules.map((rule) => rule.id);

    server.use(
      http.delete("*/api/v1/alert-rules/:id", () =>
        HttpResponse.json({ detail: "Admin role required", code: "http_403" }, { status: 403 }),
      ),
    );

    result.current.remove.remove();

    await waitFor(() => expect(result.current.remove.isPending).toBe(false));
    expect(result.current.list.rules.map((rule) => rule.id)).toEqual(before);
    expect(screen.getByText("Only workspace admins can manage alert rules")).toBeInTheDocument();
  });
});
