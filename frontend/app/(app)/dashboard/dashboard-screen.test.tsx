import { fireEvent, render, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

import { RealtimeFeedProvider } from "@/features/realtime/providers/realtime-provider";
import type { DeliveryDto } from "@/lib/api/dto";
import type { DeliveryFeed } from "@/lib/realtime/client";
import { deliveryFixtures } from "@/mocks/fixtures/deliveries";
import { server } from "@/mocks/node";
import { Harness, authenticateForTests } from "@/tests/harness";

import { DashboardScreen } from "./dashboard-screen";

/**
 * The screen against the real MSW backend, with the one thing MSW cannot
 * serve — the socket — replaced by an inert fake feed through the provider's
 * `createFeed` seam. What is asserted is the composition: server numbers land
 * in the tiles (with "—" for the measurements nobody took), the board draws
 * the real endpoints, and the pause toggle flips the feed's state.
 */

const WORKSPACE = "b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403";

function createInertFeed(): DeliveryFeed {
  return {
    state: "idle",
    lastEventAt: null,
    connect: vi.fn(),
    close: vi.fn(),
    subscribe: () => () => {},
    subscribeState: () => () => {},
  };
}

const inertFeed = createInertFeed();
const createFeed = () => inertFeed;

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <Harness>
      <RealtimeFeedProvider workspaceId={WORKSPACE} createFeed={createFeed}>
        {children}
      </RealtimeFeedProvider>
    </Harness>
  );
}

function renderScreen() {
  return render(<DashboardScreen />, { wrapper: Wrapper });
}

/** The tile is its label's nearest bordered box; scoping keeps "3" unambiguous. */
function tile(label: string) {
  const heading = screen.getByText(label);
  const box = heading.closest("div");
  if (box === null) throw new Error(`No tile container for "${label}"`);
  return within(box);
}

function overviewBody(overrides: Record<string, unknown> = {}) {
  return {
    total_events: 42,
    success_rate: 97.5,
    p50_latency_ms: 120,
    p95_latency_ms: 812,
    failed_last_24h: 3,
    endpoints_active: 2,
    endpoints_disabled: 1,
    ...overrides,
  };
}

/** A durable-`pending` row; a future retry with attempts behind it derives `retrying`. */
function pendingRow(suffix: string, nextRetryAt: string | null, attempts: number): DeliveryDto {
  return {
    ...deliveryFixtures[0]!,
    id: `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`,
    status: "pending",
    attempt_count: attempts,
    last_http_status: attempts > 0 ? 500 : null,
    last_latency_ms: attempts > 0 ? 220 : null,
    next_retry_at: nextRetryAt,
    completed_at: null,
  };
}

beforeEach(authenticateForTests);

describe("DashboardScreen", () => {
  it("renders the server-computed numbers into the tiles", async () => {
    server.use(http.get("*/api/v1/analytics/overview", () => HttpResponse.json(overviewBody())));

    renderScreen();

    expect(await screen.findByText("97.5%")).toBeInTheDocument();
    expect(tile("Failed attempts (24h)").getByText("3")).toBeInTheDocument();
    expect(tile("p95 latency").getByText("812ms")).toBeInTheDocument();
    expect(tile("p95 latency").getByText("server-computed")).toBeInTheDocument();
  });

  it("renders an em dash for percentiles nobody measured", async () => {
    server.use(
      http.get("*/api/v1/analytics/overview", () =>
        HttpResponse.json(overviewBody({ p50_latency_ms: null, p95_latency_ms: null })),
      ),
    );

    renderScreen();

    await screen.findByText("97.5%");
    // "—", not "0ms": a latency nobody measured is not a latency of zero.
    expect(tile("p95 latency").getByText("—")).toBeInTheDocument();
  });

  it("counts the in-retry tile off the bounded pending sample", async () => {
    const future = new Date(Date.now() + 5 * 60_000).toISOString();
    server.use(
      http.get("*/api/v1/analytics/overview", () => HttpResponse.json(overviewBody())),
      http.get("*/api/v1/deliveries", ({ request }) => {
        const status = new URL(request.url).searchParams.get("status");
        if (status !== "pending") return HttpResponse.json([]);
        return HttpResponse.json([
          // Two in backoff (derived `retrying`), one freshly queued (`pending`).
          pendingRow("1", future, 2),
          pendingRow("2", future, 1),
          pendingRow("3", null, 0),
        ]);
      }),
    );

    renderScreen();

    expect(await tile("In retry").findByText("2")).toBeInTheDocument();
    expect(tile("In retry").getByText("of newest pending page")).toBeInTheDocument();
  });

  it("lists the workspace's real endpoints under endpoint health, with server numbers", async () => {
    renderScreen();

    // The MSW endpoint fixtures, each linking to its analytics page.
    const health = within(screen.getByRole("region", { name: "Endpoint health" }));
    const row = await health.findByRole("link", { name: /api\.acme\.example/ });
    expect(row.getAttribute("href")).toMatch(/^\/analytics\/endpoints\//);
    // The rate is the analytics rollup's, not the stream's: it resolves from
    // REST even though the inert feed here never emits a single outcome.
    expect(await within(row).findByText(/%$/)).toBeInTheDocument();
  });

  it("labels the throughput strip as the live tail, empty until the stream speaks", () => {
    renderScreen();

    expect(
      screen.getByRole("img", { name: /^Outcomes per second over the last 40 seconds/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("last 40s, live tail")).toBeInTheDocument();
    expect(screen.getByText("Waiting for outcomes from the stream")).toBeInTheDocument();
  });

  it("rolls the all-time events headline from the overview", async () => {
    server.use(
      http.get("*/api/v1/analytics/overview", () =>
        HttpResponse.json(overviewBody({ total_events: 12_840 })),
      ),
    );

    renderScreen();

    // Rolled digits are hidden from assistive tech; the formatted value is not.
    expect(await screen.findByText("12,840")).toHaveClass("sr-only");
  });

  it("shows the stream status beside the heading", () => {
    renderScreen();

    // The inert feed never leaves `idle`, which the indicator words as offline.
    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Dashboard");
  });

  it("pauses and resumes the feed from the screen-owned toggle", () => {
    renderScreen();

    const pause = screen.getByRole("button", { name: "Pause live updates" });
    expect(pause).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(pause);

    const resume = screen.getByRole("button", { name: "Resume live updates" });
    expect(resume).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(resume);
    expect(screen.getByRole("button", { name: "Pause live updates" })).toBeInTheDocument();
  });

  it("offers a retry when the overview fails without taking down the board", async () => {
    server.use(
      http.get("*/api/v1/analytics/overview", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 }),
      ),
    );

    renderScreen();

    expect(await screen.findByText("The overview didn't load")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    // The board and feed keep rendering — their data does not come from the overview.
    expect(screen.getByText("Live feed")).toBeInTheDocument();
  });
});
