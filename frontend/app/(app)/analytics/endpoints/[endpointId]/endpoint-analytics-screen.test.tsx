import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { ENDPOINT_IDS } from "@/mocks/fixtures/endpoints";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";
import { Harness, authenticateForTests } from "@/tests/harness";

import { EndpointAnalyticsScreen } from "./endpoint-analytics-screen";

/**
 * The per-endpoint rollup screen: numbers straight off the mock's arithmetic,
 * the reasons table with its 24h-only footnote, and the anti-enumeration 404
 * worded without resolving its deliberate ambiguity.
 */

beforeEach(authenticateForTests);

function renderScreen(endpointId: string = ENDPOINT_IDS.staging) {
  return render(<EndpointAnalyticsScreen endpointId={endpointId} />, { wrapper: Harness });
}

describe("EndpointAnalyticsScreen", () => {
  it("names the endpoint by URL and renders the authoritative tiles", async () => {
    renderScreen();

    // The staging endpoint's only completed row is the dead-lettered fixture,
    // so every number is hand-derivable: 0% success over 1 delivery.
    expect(await screen.findByText("https://staging.zephyr.example/ingest")).toBeInTheDocument();
    expect(await screen.findByText("0.0%")).toBeInTheDocument();
    expect(screen.getByText("Total attempts")).toBeInTheDocument();
    // p50 and p95 over the single 9,987ms latency are the same number.
    expect(screen.getAllByText("9,987ms")).toHaveLength(2);
  });

  it("tables the failure reasons with their share, and says the window out loud", async () => {
    renderScreen();

    expect(await screen.findByText("5xx")).toBeInTheDocument();
    expect(screen.getByText("100.0%")).toBeInTheDocument();
    expect(screen.getByText(/Reasons cover the last 24 hours only/)).toBeInTheDocument();
  });

  it("shows when the endpoint last failed", async () => {
    renderScreen();

    expect(await screen.findByText(/last failure/)).toBeInTheDocument();
    // The fixture has failed, so the line carries a real timestamp, not "never".
    expect(screen.queryByText(/never/)).not.toBeInTheDocument();
  });

  /**
   * 404 covers "deleted" and "someone else's" identically by design — the
   * sentence keeps that ambiguity rather than resolving it, and offers no
   * retry because retrying a 404 cannot change the answer.
   */
  it("words the anti-enumeration 404 without pretending to know which case it is", async () => {
    renderScreen("00000000-0000-4000-8000-000000000000");

    expect(
      await screen.findByText("This endpoint does not exist or is not yours"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(screen.getByText("← Analytics")).toBeInTheDocument();
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = renderScreen();

    await screen.findByText("5xx");
    await expectNoAxeViolations(container);
    restore();
  });
});
