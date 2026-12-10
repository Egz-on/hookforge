import { act, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetAccessGrantForTests } from "@/lib/api/access-token";
import { applySessionGrant, clearSession, resetRefreshStateForTests } from "@/lib/api/auth-refresh";
import { AppError } from "@/lib/api/errors";
import { sessionRefresh } from "@/lib/api/session-client";

import { MarketingAuthLinks } from "./marketing-auth-links";

vi.mock("@/lib/api/session-client", () => ({
  sessionRefresh: vi.fn(),
  sessionLogout: vi.fn().mockResolvedValue(undefined),
}));

const grant = { accessToken: "test-access-token", expiresIn: 900 };
const refresh = vi.mocked(sessionRefresh);

beforeEach(() => {
  refresh.mockReset();
});

afterEach(() => {
  resetAccessGrantForTests();
  resetRefreshStateForTests();
});

function expectGuestLinks() {
  expect(screen.getByRole("link", { name: "Login" })).toHaveAttribute("href", "/login");
  expect(screen.getByRole("link", { name: "Register" })).toHaveAttribute("href", "/register");
  expect(screen.queryByRole("link", { name: "Open dashboard" })).not.toBeInTheDocument();
}

describe("marketing auth navigation", () => {
  it("serves usable login and register links in static HTML without reading browser session state", () => {
    applySessionGrant(grant);

    const html = renderToString(<MarketingAuthLinks />);

    expect(html).toContain('href="/login"');
    expect(html).toContain('href="/register"');
    expect(html).not.toContain("Open dashboard");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("shows login and register while checking and after an expired or absent session", async () => {
    let rejectRefresh!: (reason: unknown) => void;
    refresh.mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectRefresh = reject;
        }),
    );
    render(<MarketingAuthLinks />);

    expectGuestLinks();

    await act(async () => {
      rejectRefresh(new AppError("auth", "No session to refresh."));
    });

    expectGuestLinks();
  });

  it("restores a valid session and replaces the guest links with the correct dashboard link", async () => {
    refresh.mockResolvedValue(grant);
    render(<MarketingAuthLinks />);

    expect(await screen.findByRole("link", { name: "Open dashboard" })).toHaveAttribute(
      "href",
      "/dashboard",
    );
    expect(screen.queryByRole("link", { name: "Login" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Register" })).not.toBeInTheDocument();
  });

  it("uses an existing login and returns to guest links when the session is cleared", () => {
    applySessionGrant(grant);
    render(<MarketingAuthLinks />);

    expect(screen.getByRole("link", { name: "Open dashboard" })).toHaveAttribute(
      "href",
      "/dashboard",
    );
    expect(refresh).not.toHaveBeenCalled();

    act(() => clearSession({ revokeAtBff: false }));

    expectGuestLinks();
  });

  it("keeps guest navigation available if the session service cannot be reached", async () => {
    refresh.mockRejectedValue(new AppError("network", "Session service unavailable."));

    await act(async () => {
      render(<MarketingAuthLinks />);
    });

    expectGuestLinks();
  });
});
