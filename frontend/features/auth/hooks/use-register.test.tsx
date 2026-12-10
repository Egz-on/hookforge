import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { QueryProvider } from "@/features/query/providers/query-provider";
import { resetAccessGrantForTests } from "@/lib/api/access-token";
import { resetRefreshStateForTests } from "@/lib/api/auth-refresh";
import { ApiError, AppError, normalizeError } from "@/lib/api/errors";
import type { SessionGrantDto } from "@/lib/api/schemas/auth";
import { sessionRefresh, sessionRegister } from "@/lib/api/session-client";

import { RegisterForm } from "../components/register-form";
import { SessionProvider, useSession } from "../providers/session-provider";

import { useRegister } from "./use-register";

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

const register = vi.mocked(sessionRegister);
const refresh = vi.mocked(sessionRefresh);

const VALUES = {
  email: "ada@example.com",
  password: "correct-horse",
  workspaceName: "Acme",
};

function token(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, jti: "jti_1", type: "access", iat: 1, exp: 2 }),
  ).toString("base64url");

  return `header.${payload}.signature`;
}

const GRANT: SessionGrantDto = {
  accessToken: token("usr_new"),
  expiresIn: 900,
};

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryProvider>
      <SessionProvider>{children}</SessionProvider>
    </QueryProvider>
  );
}

/**
 * The hook wired to the form exactly as `RegisterScreen` wires it — repeated here
 * rather than imported because `register-screen.test` stubs `useRegister`, and a
 * stubbed hook is the one thing this test cannot use.
 */
function RegisterComposition() {
  const { submit, isPending, errorMessage, fieldErrors } = useRegister();

  return (
    <RegisterForm
      onSubmit={submit}
      pending={isPending}
      errorMessage={errorMessage}
      fieldErrors={fieldErrors}
    />
  );
}

function mountRegister() {
  return renderHook(() => ({ register: useRegister(), session: useSession() }), {
    wrapper: Wrapper,
  });
}

beforeEach(() => {
  resetAccessGrantForTests();
  resetRefreshStateForTests();
  replace.mockClear();
  register.mockReset();
  refresh.mockReset();
  refresh.mockRejectedValue(new AppError("auth", "No session", { status: 401 }));
});

describe("useRegister", () => {
  it("lands on the dashboard already signed in", async () => {
    register.mockResolvedValue(GRANT);

    const { result } = mountRegister();
    await waitFor(() => expect(result.current.session.status).toBe("anonymous"));

    await act(async () => result.current.register.submit(VALUES));

    // The BFF chains the login, so one call is all this hook makes. The new
    // workspace is not in the answer and no longer needs to be: it arrives with
    // the `/me` query, alongside every other membership the account has.
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith(VALUES);
    expect(result.current.session.status).toBe("authenticated");
    expect(replace).toHaveBeenCalledWith("/dashboard");
  });

  it("marks a taken email on the email field", async () => {
    register.mockRejectedValue(
      normalizeError(
        new ApiError(409, "UserAlreadyExistsError", "An account with that email already exists.", {
          body: {
            detail: "An account with that email already exists.",
            code: "UserAlreadyExistsError",
          },
        }),
      ),
    );

    const { result } = mountRegister();
    await act(async () => result.current.register.submit(VALUES));

    // The backend implies the field through the error code rather than a `loc`;
    // a banner here would leave the offending input unmarked.
    await waitFor(() =>
      expect(result.current.register.fieldErrors).toEqual({
        email: "An account with that email already exists.",
      }),
    );
    expect(result.current.register.errorMessage).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it("marks a rejected password on the password field", async () => {
    register.mockRejectedValue(
      normalizeError(
        new ApiError(422, "WeakPasswordError", "Password must be at least 8 characters", {
          body: { detail: "Password must be at least 8 characters", code: "WeakPasswordError" },
        }),
      ),
    );

    const { result } = mountRegister();
    await act(async () => result.current.register.submit(VALUES));

    await waitFor(() =>
      expect(result.current.register.fieldErrors).toEqual({
        password: "Password must be at least 8 characters",
      }),
    );
  });

  it("puts the wire's snake_case workspace field on the workspace input", async () => {
    // The one path no single unit can prove. The BFF route translates
    // `workspaceName` to `workspace_name` on the way out and hands the backend's
    // 422 straight back, so what the browser receives is the wire's spelling —
    // and what `RegisterForm` indexes by is the schema's. This mounts the real
    // hook and the real form against the real 422 body, because the seam between
    // them is exactly where the two spellings used to be reconciled by hand.
    const detail = "body.workspace_name: String should have at least 1 character";
    register.mockRejectedValue(
      normalizeError(
        new ApiError(422, "ValidationError", detail, {
          body: { detail, code: "ValidationError" },
        }),
      ),
    );

    render(
      <Wrapper>
        <RegisterComposition />
      </Wrapper>,
    );

    await userEvent.type(screen.getByLabelText(/^Email/), VALUES.email);
    await userEvent.type(screen.getByLabelText(/^Password/), VALUES.password);
    await userEvent.type(screen.getByLabelText(/^Workspace name/), VALUES.workspaceName);
    await userEvent.click(screen.getByRole("button", { name: "Create workspace" }));

    const workspace = screen.getByLabelText(/^Workspace name/);
    await waitFor(() => expect(workspace).toHaveAttribute("aria-invalid", "true"));

    const described = (workspace.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");

    expect(described).toContain("String should have at least 1 character");
  });

  it("does not claim the password was wrong when the account was created", async () => {
    // The register succeeded and the chained login was refused — rare, and the
    // one case where "invalid email or password" would be an outright lie.
    register.mockRejectedValue(new AppError("auth", "Invalid credentials", { status: 401 }));

    const { result } = mountRegister();
    await act(async () => result.current.register.submit(VALUES));

    await waitFor(() =>
      expect(result.current.register.errorMessage).toBe(
        "Your account was created, but signing in failed. Try logging in.",
      ),
    );
  });

  it("shows the service's own sentence for anything else", async () => {
    register.mockRejectedValue(
      new AppError("server", "The service is having trouble. Try again in a moment.", {
        status: 503,
      }),
    );

    const { result } = mountRegister();
    await act(async () => result.current.register.submit(VALUES));

    await waitFor(() =>
      expect(result.current.register.errorMessage).toBe(
        "The service is having trouble. Try again in a moment.",
      ),
    );
  });
});
