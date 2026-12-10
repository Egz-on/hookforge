import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import DashboardPage, { metadata } from "./page";

/**
 * The page is a server shell around a client screen, and the split is the
 * assertion: metadata and composition live here, everything dynamic lives in
 * `dashboard-screen.tsx` (and is tested there, with the providers it needs).
 * The screen is stubbed so this stays a test about the page — mounting the
 * real one would drag four slices' hooks into a test about a title.
 */
vi.mock("./dashboard-screen", () => ({
  DashboardScreen: () => <div data-testid="dashboard-screen" />,
}));

describe("app/(app)/dashboard", () => {
  it("titles itself Dashboard", () => {
    expect(metadata.title).toBe("Dashboard");
  });

  it("renders the screen and nothing else — the page is composition only", () => {
    const { container } = render(<DashboardPage />);

    expect(screen.getByTestId("dashboard-screen")).toBeInTheDocument();
    expect(container.firstElementChild).toBe(screen.getByTestId("dashboard-screen"));
  });

  /**
   * A synchronous server component: the screen reads no search params, so
   * there is no `Suspense` boundary and nothing to await — the page renders in
   * one pass and the client boundary starts at the screen.
   */
  it("is a server component with nothing to await", () => {
    expect(DashboardPage()).not.toBeInstanceOf(Promise);
  });
});
