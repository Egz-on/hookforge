import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { QueryProvider } from "@/features/query/providers/query-provider";
import { resetAccessGrantForTests } from "@/lib/api/access-token";
import { resetRefreshStateForTests } from "@/lib/api/auth-refresh";
import { ApiError, AppError, normalizeError } from "@/lib/api/errors";
import type { SessionGrantDto } from "@/lib/api/schemas/auth";
import { sessionLogin, sessionRefresh } from "@/lib/api/session-client";

import { SessionProvider, useSession } from "../providers/session-provider";

import { useLogin } from "./use-login";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/lib/api/session-client", () => ({
  sessionLogin: vi.fn(),
  sessionRegister: vi.fn(),
  sessionRefresh: vi.fn(),
  // Resolves, because the real one returns `Promise<void>` and `clearSession`
  // now calls it on every session teardown — a bare `vi.fn()` hands back
  // `undefined` and makes this mock the only caller in the app that cannot be
  // awaited.
  sessionLogout: vi.fn(() => Promise.resolve()),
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

const login = vi.mocked(sessionLogin);
const refresh = vi.mocked(sessionRefresh);

const CREDENTIALS = { email: "ada@example.com", password: "correct-horse" };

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

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryProvider>
      <SessionProvider>{children}</SessionProvider>
    </QueryProvider>
  );
}

/** Mounted together so a test can assert the session the mutation seeded. */
function mountLogin(next?: string | null) {
  return renderHook(() => ({ login: useLogin({ next }), session: useSession() }), {
    wrapper: Wrapper,
  });
}

beforeEach(() => {
  resetAccessGrantForTests();
  resetRefreshStateForTests();
  replace.mockClear();
  login.mockReset();
  refresh.mockReset();
  // No refresh cookie: the boot rehydration settles as anonymous, which is the
  // state a login form is actually rendered in.
  refresh.mockRejectedValue(new AppError("auth", "No session", { status: 401 }));
});

describe("useLogin", () => {
  it("seeds the session before it navigates", async () => {
    login.mockResolvedValue(GRANT);

    const { result } = mountLogin();
    await waitFor(() => expect(result.current.session.status).toBe("anonymous"));

    await act(async () => result.current.login.submit(CREDENTIALS));

    // Order matters: `(app)` renders against the session, so arriving there
    // without a token would paint a signed-out shell and fire queries with no
    // bearer. The assertion can only see the outcome, hence both.
    expect(result.current.session.status).toBe("authenticated");
    // The user id off the token, and no email: the grant carries none, so the
    // address arrives one `/me` round-trip after this — which is the whole of
    // what changed when the login route stopped echoing back what was typed.
    expect(result.current.session.session?.userId).toBe("usr_1");
    expect(result.current.session.session?.email).toBeNull();
    expect(replace).toHaveBeenCalledWith("/dashboard");
  });

  it("returns the user to the page the gate interrupted", async () => {
    login.mockResolvedValue(GRANT);

    const { result } = mountLogin("/deliveries?status=failed");
    await act(async () => result.current.login.submit(CREDENTIALS));

    expect(replace).toHaveBeenCalledWith("/deliveries?status=failed");
  });

  it("ignores a next that points off-origin", async () => {
    login.mockResolvedValue(GRANT);

    const { result } = mountLogin("//evil.com");
    await act(async () => result.current.login.submit(CREDENTIALS));

    // The whole point of `safeNextPath`: a crafted link must not turn our own
    // login form into a redirect to somebody else's password page.
    expect(replace).toHaveBeenCalledWith("/dashboard");
  });

  it("says one thing about a rejected credential", async () => {
    login.mockRejectedValue(
      new AppError("auth", "Incorrect email or password", {
        status: 401,
        code: "InvalidCredentialsError",
      }),
    );

    const { result } = mountLogin();
    await act(async () => result.current.login.submit(CREDENTIALS));

    await waitFor(() =>
      expect(result.current.login.errorMessage).toBe("Invalid email or password."),
    );
    expect(result.current.login.fieldErrors).toEqual({});
    expect(replace).not.toHaveBeenCalled();
  });

  it("puts a field-level failure on the field, not in the banner", async () => {
    login.mockRejectedValue(
      normalizeError(
        new ApiError(422, "validation_error", "body.email: value is not a valid email address", {
          body: { detail: "body.email: value is not a valid email address" },
        }),
      ),
    );

    const { result } = mountLogin();
    await act(async () => result.current.login.submit(CREDENTIALS));

    await waitFor(() =>
      expect(result.current.login.fieldErrors).toEqual({
        email: "value is not a valid email address",
      }),
    );
    expect(result.current.login.errorMessage).toBeNull();
  });

  it("shows the service's own sentence for a failure that is not about credentials", async () => {
    login.mockRejectedValue(
      new AppError("network", "The app could not reach its session service."),
    );

    const { result } = mountLogin();
    await act(async () => result.current.login.submit(CREDENTIALS));

    await waitFor(() =>
      expect(result.current.login.errorMessage).toBe(
        "The app could not reach its session service.",
      ),
    );
  });

  it("reports pending while the exchange is in flight and clears on reset", async () => {
    let settle: (grant: SessionGrantDto) => void = () => {};
    login.mockImplementation(
      () =>
        new Promise<SessionGrantDto>((resolve) => {
          settle = resolve;
        }),
    );

    const { result } = mountLogin();

    act(() => result.current.login.submit(CREDENTIALS));
    await waitFor(() => expect(result.current.login.isPending).toBe(true));

    settle(GRANT);
    await waitFor(() => expect(result.current.login.isPending).toBe(false));

    act(() => result.current.login.reset());
    expect(result.current.login.errorMessage).toBeNull();
  });

  it("keeps the same fieldErrors object across renders", async () => {
    login.mockResolvedValue(GRANT);

    const { result, rerender } = mountLogin();
    const first = result.current.login.fieldErrors;

    rerender();

    // A new object every render would restart any effect a form runs on it.
    expect(result.current.login.fieldErrors).toBe(first);
  });
});
