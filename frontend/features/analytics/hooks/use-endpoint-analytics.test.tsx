import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { isAppError } from "@/lib/api/errors";
import { ENDPOINT_IDS } from "@/mocks/fixtures/endpoints";
import { Harness, authenticateForTests } from "@/tests/harness";

import { useEndpointAnalytics } from "./use-endpoint-analytics";

/**
 * The per-endpoint rollup read: DTO → view-model in the queryFn, and the
 * anti-enumeration 404 surfaced as an error the screen can word.
 */

beforeEach(authenticateForTests);

function renderAnalytics(endpointId: string) {
  return renderHook(() => useEndpointAnalytics(endpointId), { wrapper: Harness });
}

describe("useEndpointAnalytics", () => {
  it("maps the rollup into a view-model", async () => {
    // The staging endpoint's only completed fixture row is the dead-lettered
    // one (http 500), so every number below is derivable by hand.
    const { result } = renderAnalytics(ENDPOINT_IDS.staging);
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const analytics = result.current.analytics;
    expect(analytics).not.toBeNull();
    expect(analytics?.successRate).toBe(0);
    expect(analytics?.totalDeliveries).toBe(1);
    expect(analytics?.failureReasons.get("5xx")).toBe(1);
    expect(analytics?.lastFailure).toBeInstanceOf(Date);
  });

  it("surfaces the anti-enumeration 404 as a not_found error", async () => {
    const { result } = renderAnalytics("00000000-0000-4000-8000-000000000000");
    await waitFor(() => expect(result.current.error).not.toBeNull());

    expect(result.current.analytics).toBeNull();
    const error = result.current.error;
    expect(isAppError(error) && error.kind === "not_found").toBe(true);
  });
});
