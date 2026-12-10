import { act, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { QueryProvider } from "@/features/query/providers/query-provider";
import { ToastProvider } from "@/features/toast/providers/toast-provider";
import { resetAccessGrantForTests } from "@/lib/api/access-token";
import { resetRefreshStateForTests } from "@/lib/api/auth-refresh";
import { AppError } from "@/lib/api/errors";
import type { SessionGrantDto } from "@/lib/api/schemas/auth";
import { sessionLogout, sessionRefresh } from "@/lib/api/session-client";

import { SessionProvider, useSession } from "../providers/session-provider";

import { useLogout } from "./use-logout";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/lib/api/session-client", () => ({
  sessionLogin: vi.fn(),
  sessionRegister: vi.fn(),
  sessionRefresh: vi.fn(),
  sessionLogout: vi.fn(),
}));

/**
 * The identity query is stubbed: it is covered in `use-me.test.tsx`, and left
 * real it would drive `apiRequest` against a token this file mints by hand — two
 * 401s and a `clearSession()` later, every assertion here would be about a
 * session torn down by a query none of these tests are about.
 */
vi.mock("../hooks/use-me", () => ({
  ME_QUERY_KEY: ["session", "me"] as const,
  useMe: () => ({ email: null, workspaces: [], isLoading: false, error: null }),
}));

const logout = vi.mocked(sessionLogout);
const refresh = vi.mocked(sessionRefresh);

function token(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, jti: "jti_1", type: "access", iat: 1, exp: 2 }),
  ).toString("base64url");

  return `header.${payload}.signature`;
}

const GRANT: SessionGrantDto = {
  accessToken: token("usr_1"),
  expiresIn: 900,
};

/**
 * `ToastProvider` is not scenery: `useLogout` reports a failed revoke through
 * `useErrorToast`, which throws without one. Mounting it here is the same stack
 * `app/providers.tsx` composes, so the test cannot pass against a tree the app
 * does not actually build.
 */
function mountLogout() {
  return renderHook(() => ({ logout: useLogout(), session: useSession() }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryProvider>
        <ToastProvider>
          <SessionProvider>{children}</SessionProvider>
        </ToastProvider>
      </QueryProvider>
    ),
  });
}

beforeEach(() => {
  resetAccessGrantForTests();
  resetRefreshStateForTests();
  replace.mockClear();
  logout.mockReset();
  refresh.mockReset();
  refresh.mockResolvedValue(GRANT);
  logout.mockResolvedValue(undefined);
});

describe("useLogout", () => {
  it("revokes, clears the session and leaves for the login screen", async () => {
    const { result } = mountLogout();
    await waitFor(() => expect(result.current.session.status).toBe("authenticated"));

    await act(async () => result.current.logout.logout());

    await waitFor(() => expect(result.current.session.status).toBe("anonymous"));
    expect(logout).toHaveBeenCalledTimes(1);
    // `replace`, so Back cannot return to a shell whose session no longer exists.
    expect(replace).toHaveBeenCalledWith("/login");
  });

  it("stays put and says so when the revoke request never arrives", async () => {
    logout.mockRejectedValue(new AppError("network", "unreachable"));

    const { result } = mountLogout();
    await waitFor(() => expect(result.current.session.status).toBe("authenticated"));

    await act(async () => result.current.logout.logout());

    // The failure is announced rather than navigated past. Both cookies are
    // httpOnly, so a request that never reached the BFF cleared nothing: the
    // session is still live, and sending the user to `/login` would claim
    // otherwise — while the gate, reading the still-present hint cookie, bounced
    // them back to the console anyway.
    await waitFor(() => expect(screen.getByText("Could not sign out")).toBeInTheDocument());
    expect(replace).not.toHaveBeenCalled();
    expect(result.current.session.status).toBe("authenticated");
  });
});
