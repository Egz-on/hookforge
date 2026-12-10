import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AnalyticsOverviewDto, DeliveryDto } from "@/lib/api/dto";
import { deliveryFixtures } from "@/mocks/fixtures/deliveries";
import { server } from "@/mocks/node";
import { expectNoAxeViolations, withTheme } from "@/tests/a11y";
import { Harness, authenticateForTests } from "@/tests/harness";

import { AnalyticsScreen } from "./analytics-screen";

/**
 * The analytics page against the live mock store: tiles that answer with the
 * server's own arithmetic, the null-honesty of the percentile tiles, and the
 * sampled-window note that appears exactly when the series hit its cap.
 *
 * The router is mocked the way every URL-state test mocks it: the range is
 * read from `useSearchParams`, and what matters is what the screen asks the
 * router to do.
 */

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
let params = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/analytics",
  useSearchParams: () => params,
}));

beforeEach(() => {
  authenticateForTests();
  params = new URLSearchParams();
  replace.mockClear();
});

function renderScreen() {
  return render(<AnalyticsScreen />, { wrapper: Harness });
}

/** A page of recent completed rows, so the series has something in its window. */
function recentPage(count: number, offset: number): DeliveryDto[] {
  const completedAt = new Date(Date.now() - 60_000).toISOString();
  return Array.from({ length: count }, (_, index) => ({
    ...deliveryFixtures[0]!,
    id: `00000000-0000-4000-8000-${String(offset + index).padStart(12, "0")}`,
    completed_at: completedAt,
  }));
}

describe("AnalyticsScreen", () => {
  it("renders the headline tiles from the server-computed overview", async () => {
    renderScreen();

    // Two completed fixtures, one success: the mock computes 50%, so the tile
    // showing it proves the wire value landed rather than a local guess.
    expect(await screen.findByText("50.0%")).toBeInTheDocument();
    // p95 over the completed latencies [143, 9987].
    expect(await screen.findByText("9,987ms")).toBeInTheDocument();
    expect(screen.getByText("Success rate")).toBeInTheDocument();
    expect(screen.getByText("Total attempts")).toBeInTheDocument();
  });

  it("prints an em dash for percentiles nobody measured — never 0ms", async () => {
    server.use(
      http.get("*/api/v1/analytics/overview", () =>
        HttpResponse.json({
          total_events: 0,
          success_rate: 0,
          p50_latency_ms: null,
          p95_latency_ms: null,
          failed_last_24h: 0,
          endpoints_active: 0,
          endpoints_disabled: 0,
        } satisfies AnalyticsOverviewDto),
      ),
    );

    renderScreen();

    expect(await screen.findByText("—")).toBeInTheDocument();
    expect(screen.queryByText("0ms")).not.toBeInTheDocument();
  });

  it("names the honesty split in its own prose", async () => {
    renderScreen();

    expect(await screen.findByText(/derived in this tab from a sample/)).toBeInTheDocument();
  });

  it("offers a wider window when the current one has nothing to plot", async () => {
    const user = userEvent.setup();
    renderScreen();

    // The seeded fixtures completed on 21 July — outside the default 24h
    // window — so the trend region is honestly empty.
    expect(await screen.findByText("No completed deliveries in this window")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Widen to 7 days" }));
    expect(replace).toHaveBeenCalledWith("/analytics?range=7d", { scroll: false });
  });

  it("prints the sampled-window note when the series hit its page cap", async () => {
    server.use(
      http.get("*/api/v1/deliveries", ({ request }) => {
        const offset = Number(new URL(request.url).searchParams.get("offset") ?? "0");
        return HttpResponse.json(recentPage(200, offset));
      }),
    );

    renderScreen();

    expect(
      await screen.findByText(/most recent 1,000 outcomes/, undefined, { timeout: 3_000 }),
    ).toBeInTheDocument();
    // With rows in the window the three chart panels are up too.
    expect(screen.getByRole("img", { name: "Delivery volume by outcome" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Delivery latency percentiles" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Delivery success rate" })).toBeInTheDocument();
  });

  it("links every endpoint to its own analytics page", async () => {
    renderScreen();

    const link = (await screen.findByText("https://api.acme.example/hooks/orders")).closest("a");
    expect(link).toHaveAttribute(
      "href",
      "/analytics/endpoints/6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5",
    );
  });

  it.each(["dark", "light"] as const)("has no axe violations in the %s theme", async (theme) => {
    const restore = withTheme(theme);
    const { container } = renderScreen();

    await screen.findByText("50.0%");
    await screen.findByText("https://api.acme.example/hooks/orders");
    await expectNoAxeViolations(container);
    restore();
  });
});
