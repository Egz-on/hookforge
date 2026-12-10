import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import type { AlertNotificationDto } from "@/lib/api/dto";
import { alertNotificationFixtures } from "@/mocks/fixtures/alert-notifications";
import { ALERT_RULE_IDS } from "@/mocks/fixtures/alert-rules";
import { server } from "@/mocks/node";
import { Harness, authenticateForTests } from "@/tests/harness";

import { useAlertNotifications } from "./use-alert-notifications";

/**
 * Offset pagination over the seeded 55-row ledger — deliberately five rows
 * past the 50-row page, so the second-page path runs against the *real*
 * handler rather than a synthetic override.
 */

beforeEach(authenticateForTests);

function renderNotifications() {
  return renderHook(() => useAlertNotifications(), { wrapper: Harness });
}

/** A page of `count` synthetic rows, for the boundary the fixtures cannot reach. */
function page(count: number, offset: number): AlertNotificationDto[] {
  return Array.from({ length: count }, (_, index) => ({
    ...alertNotificationFixtures[0]!,
    id: `00000000-bbbb-4000-8000-${String(offset + index).padStart(12, "0")}`,
  }));
}

describe("useAlertNotifications", () => {
  it("maps the wire rows into view-models", async () => {
    const { result } = renderNotifications();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const first = result.current.notifications[0]!;
    // Fixture row 0: index divisible by 3 → the workspace-wide rule, and by 7
    // → a failed send. Asserting both proves the mapper ran, not just a fetch.
    expect(first.ruleId).toBe(ALERT_RULE_IDS.workspaceWide);
    expect(first.status).toBe("failed");
    expect(first.sentAt).toBeInstanceOf(Date);
    expect(first.deliveryId).toBeNull();
  });

  it("reports a next page after an exactly-full first one", async () => {
    const { result } = renderNotifications();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // 55 seeded rows against a limit of 50: the first page is full, so the
    // hook cannot yet know whether more exist — it must say there are.
    expect(result.current.notifications).toHaveLength(50);
    expect(result.current.hasNextPage).toBe(true);
  });

  it("loads the five-row remainder and then reports the end", async () => {
    const { result } = renderNotifications();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    result.current.fetchNextPage();

    await waitFor(() => expect(result.current.notifications).toHaveLength(55));
    expect(result.current.hasNextPage).toBe(false);
  });

  it("puts limit and offset on the wire, deriving the offset from rows held", async () => {
    const queries: Array<{ limit: string | null; offset: string | null }> = [];

    server.use(
      http.get("*/api/v1/alert-notifications", ({ request }) => {
        const params = new URL(request.url).searchParams;
        queries.push({ limit: params.get("limit"), offset: params.get("offset") });
        const offset = Number(params.get("offset") ?? 0);
        // A full first page, then a short second — offsets derived from
        // `pages.length * limit` would agree here, but the assertion is on the
        // literal parameters the contract names.
        return HttpResponse.json(offset === 0 ? page(50, 0) : page(5, 50));
      }),
    );

    const { result } = renderNotifications();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    result.current.fetchNextPage();

    await waitFor(() => expect(result.current.notifications).toHaveLength(55));
    expect(queries).toEqual([
      { limit: "50", offset: "0" },
      { limit: "50", offset: "50" },
    ]);
    expect(result.current.hasNextPage).toBe(false);
  });
});
