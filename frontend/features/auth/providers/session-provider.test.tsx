import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { StrictMode, useEffect, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { QueryProvider } from "@/features/query/providers/query-provider";
import { resetAccessGrantForTests } from "@/lib/api/access-token";
import { applySessionGrant, clearSession, resetRefreshStateForTests } from "@/lib/api/auth-refresh";
import { MIN_REFRESH_DELAY_MS, REFRESH_SKEW_MS } from "@/lib/api/client-config";
import { AppError } from "@/lib/api/errors";
import type { SessionGrantDto } from "@/lib/api/schemas/auth";
import { sessionLogout, sessionRefresh } from "@/lib/api/session-client";

import { ME_QUERY_KEY } from "../hooks/use-me";

import { SessionProvider, useSession } from "./session-provider";

/**
 * The BFF client is mocked, not the mutex or the token store: this provider's
 * whole job is how it drives *those*, and a test that stubbed them would assert
 * that the mocks were called rather than that a session works.
 *
 * Mocked at the module rather than through MSW because the `/api/session/*`
 * handlers are another agent's file — and because a refresh count is the
 * assertion in half of these tests, which is easier to read off a spy.
 */
vi.mock("@/lib/api/session-client", () => ({
  sessionLogin: vi.fn(),
  sessionRegister: vi.fn(),
  sessionRefresh: vi.fn(),
  sessionLogout: vi.fn(),
}));

/**
 * The identity query is mocked too, and for a different reason than the client
 * above: it is covered end-to-end in `features/auth/hooks/use-me.test.tsx`, and
 * left real it would drive `apiRequest` — which answers a 401 by refreshing and,
 * on a second 401, by clearing the session. The tokens these tests mint are
 * deliberately unreadable to the mock backend, so every case here would end with
 * the session torn down by a query none of them are about.
 *
 * `enabled` is captured rather than ignored: the gate is a claim this file makes
 * (`useMe` must not run without a token) and a mock that dropped it could not
 * fail when the gate does.
 */
const me = vi.hoisted(() => ({ enabled: false, spy: vi.fn() }));

vi.mock("../hooks/use-me", () => ({
  ME_QUERY_KEY: ["session", "me"] as const,
  useMe: ({ enabled }: { enabled: boolean }) => {
    me.enabled = enabled;
    me.spy(enabled);
    return {
      email: enabled ? IDENTITY.email : null,
      workspaces: enabled ? IDENTITY.workspaces : [],
      isLoading: false,
      error: null,
    };
  },
}));

const refresh = vi.mocked(sessionRefresh);
const logout = vi.mocked(sessionLogout);

const IDENTITY = {
  email: "ada@example.com",
  workspaces: [{ id: "ws_1", name: "Analytical Engine", role: "owner" }],
} as const;

/** 15 minutes, the backend's `access_token_ttl` default. */
const EXPIRES_IN = 900;

/** Unverified and display-only, so a header and a signature nobody reads will do. */
function token(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, jti: "jti_1", type: "access", iat: 1, exp: 2 }),
  ).toString("base64url");

  return `header.${payload}.signature`;
}

function grant(userId = "usr_1", expiresIn = EXPIRES_IN): SessionGrantDto {
  return { accessToken: token(userId), expiresIn };
}

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryProvider>
      <SessionProvider>{children}</SessionProvider>
    </QueryProvider>
  );
}

function mountSession(wrapper = Wrapper) {
  return renderHook(() => useSession(), { wrapper });
}

/** Lets the boot refresh's promise chain settle without leaning on real timers. */
async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  resetAccessGrantForTests();
  resetRefreshStateForTests();
  // `restoreMocks` only restores `vi.spyOn` spies, so a factory-made `vi.fn()`
  // would carry the previous test's call count into this one's assertions.
  refresh.mockReset();
  logout.mockReset();
  me.spy.mockReset();
  me.enabled = false;
  refresh.mockResolvedValue(grant());
  logout.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("SessionProvider — boot rehydration", () => {
  it("reports loading until the boot refresh settles, then authenticated", async () => {
    const { result } = mountSession();

    expect(result.current.status).toBe("loading");
    expect(result.current.session).toBeNull();

    await waitFor(() => expect(result.current.status).toBe("authenticated"));
    expect(result.current.session?.userId).toBe("usr_1");
  });

  it("refreshes exactly once under StrictMode's double-mounted effects", async () => {
    // Two refreshes would present the same refresh token twice; the backend is
    // entitled to read the second as a replay and revoke every session the user
    // has. This is the reason the boot guard is a ref and not a dependency array.
    function StrictWrapper({ children }: { children: ReactNode }) {
      return (
        <StrictMode>
          <Wrapper>{children}</Wrapper>
        </StrictMode>
      );
    }

    const { result } = mountSession(StrictWrapper);
    await waitFor(() => expect(result.current.status).toBe("authenticated"));

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("drops to anonymous when the refresh cookie is gone", async () => {
    refresh.mockRejectedValue(new AppError("auth", "Invalid refresh token", { status: 401 }));

    const { result } = mountSession();

    await waitFor(() => expect(result.current.status).toBe("anonymous"));
    expect(result.current.session).toBeNull();
  });

  it("does not ask who is here until there is a token to ask with", async () => {
    // The gate exists because `apiRequest` *refreshes* when memory holds no
    // token: an ungated `/me` would fire a refresh at the BFF on every cold visit
    // to `/login`, and read the 401 that comes back as a failed identity load.
    refresh.mockRejectedValue(new AppError("auth", "no cookie", { status: 401 }));

    const { result } = mountSession();
    await waitFor(() => expect(result.current.status).toBe("anonymous"));

    expect(me.spy).toHaveBeenCalled();
    expect(me.spy.mock.calls.every(([enabled]) => enabled === false)).toBe(true);

    // And the other direction, so the assertion above cannot pass by the query
    // simply never being enabled at all.
    act(() => {
      applySessionGrant(grant("usr_1"));
    });
    expect(me.enabled).toBe(true);
  });

  it("reports the identity and the memberships the query answered with", async () => {
    const { result } = mountSession();
    await waitFor(() => expect(result.current.status).toBe("authenticated"));

    expect(result.current.session).toMatchObject({
      userId: "usr_1",
      email: IDENTITY.email,
      // The first membership, which is what `/me` sorts oldest-first. Not a
      // selection — that is `WorkspaceProvider`'s, and this is where it starts.
      workspaceId: "ws_1",
    });
    expect(result.current.workspaces).toEqual(IDENTITY.workspaces);
  });

  it("skips the boot refresh when this document already holds a live token", async () => {
    // The `(auth)` → `(app)` navigation moments after login remounts the whole
    // provider tree; refreshing there spends a round-trip to arrive where we are.
    applySessionGrant(grant("usr_7"));

    const { result } = mountSession();
    await settle();

    expect(refresh).not.toHaveBeenCalled();
    expect(result.current.status).toBe("authenticated");
    expect(result.current.session?.userId).toBe("usr_7");
  });
});

describe("SessionProvider — a boot refresh that failed for the wrong reason", () => {
  /**
   * The distinction the fourth status exists for, stated as the contrast it is.
   *
   * A *rejected* refresh is not an error path, it is the anonymous path: no
   * cookie, an expired one, or one already rotated away. Anything else — the API
   * restarting, a timeout, a 502 out of the BFF — leaves `hf_rt` untouched and
   * almost certainly still valid, so answering "anonymous" is both a lie and a
   * trap. The shell leaves for `/login`, the gate reads the still-present
   * `hf_sess` and sends it straight back to `/dashboard`, and the console
   * renders for nobody until someone reloads by hand.
   */
  it.each([
    ["server", "unavailable"],
    ["network", "unavailable"],
    ["auth", "anonymous"],
    ["forbidden", "anonymous"],
  ] as const)("resolves a %s failure to %s", async (kind, status) => {
    refresh.mockRejectedValue(new AppError(kind, "the boot refresh did not land"));

    const { result } = mountSession();

    await waitFor(() => expect(result.current.status).toBe(status));
    // Either way there is no session to render a shell around; the two differ
    // only in whether the app may claim to know that nobody is here.
    expect(result.current.session).toBeNull();
  });

  it("boots again when the shell calls retry, without reading as anonymous while it does", async () => {
    // Held rather than resolved, because half of what is asserted here is the
    // status *during* the second attempt, which a settled promise skips past.
    let land!: (grantDto: SessionGrantDto) => void;
    const second = new Promise<SessionGrantDto>((resolve) => {
      land = resolve;
    });

    refresh
      .mockRejectedValueOnce(
        new AppError("server", "The service is having trouble.", { status: 502 }),
      )
      .mockReturnValueOnce(second);

    const { result } = mountSession();
    await waitFor(() => expect(result.current.status).toBe("unavailable"));

    await act(async () => {
      result.current.retry();
    });

    // The retry is in flight, and `anonymous` here would be the original bug
    // reintroduced inside its own remedy: the shell would leave for `/login`
    // and the gate, reading the `hf_sess` that is still there, would bounce it
    // straight back. `loading` is also the honest reading — we are, once again,
    // finding out who is here.
    expect(result.current.status).toBe("loading");

    await act(async () => {
      land(grant("usr_back"));
      await second;
    });

    // The `booting` ref guards the *effect* against StrictMode's double mount,
    // not the exchange itself. A retry it refused would leave a manual reload as
    // the only way out of a backend restart, which is the state this exists to
    // end.
    await waitFor(() => expect(result.current.status).toBe("authenticated"));
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(result.current.session?.userId).toBe("usr_back");
  });

  it("lets a session that is definitively over supersede an unavailable boot", async () => {
    refresh.mockRejectedValue(new AppError("network", "The session service is unreachable."));

    const { result } = mountSession();
    await waitFor(() => expect(result.current.status).toBe("unavailable"));

    // A 401 on some other request, or a refresh the mutex refused: `clearSession`
    // is the answer "there is nobody here", and it is both later and better than
    // "we could not tell". Leaving the flag set would keep offering a retry for a
    // session that cannot come back.
    act(() => {
      clearSession();
    });

    expect(result.current.status).toBe("anonymous");
  });
});

describe("SessionProvider — the proactive timer", () => {
  it("refreshes one skew before the token expires", async () => {
    vi.useFakeTimers();
    const { result } = mountSession();
    await settle();

    expect(result.current.status).toBe("authenticated");

    const due = EXPIRES_IN * 1000 - REFRESH_SKEW_MS;

    await act(async () => {
      vi.advanceTimersByTime(due - 1);
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("clamps a tiny expires_in to the floor instead of scheduling a storm", async () => {
    // 6s of life: proportional headroom would schedule at 4.8s, so the floor is
    // what actually decides — and it still lands before the token dies at 6s.
    // (Below ~6.25s the floor binds; below 5s it would outlast the grant itself,
    // which the expiry timer in `access-token.ts` then drops instead. A sub-5s
    // access token is not a configuration, it is a mistake.)
    refresh.mockResolvedValue(grant("usr_1", 6));

    vi.useFakeTimers();
    mountSession();
    await settle();

    await act(async () => {
      vi.advanceTimersByTime(MIN_REFRESH_DELAY_MS - 1);
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("keeps a short expires_in off the floor rather than looping on it", async () => {
    // The regression the proportional headroom exists for. A fixed 60s skew
    // against a 60s token is no headroom at all: the delay pinned to the 5s floor
    // and every refresh rescheduled against it — twelve rotations a minute, in
    // every open tab, forever. The headroom is a fifth of what is left instead,
    // so this refreshes at 48s.
    const expiresIn = 60;
    refresh.mockResolvedValue(grant("usr_1", expiresIn));

    vi.useFakeTimers();
    mountSession();
    await settle();

    const due = expiresIn * 1000 * (1 - 0.2);

    await act(async () => {
      vi.advanceTimersByTime(MIN_REFRESH_DELAY_MS);
    });
    // The old arithmetic would already have rotated by here, twice over.
    expect(refresh).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(due - MIN_REFRESH_DELAY_MS);
    });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("cancels the pending timer on unmount", async () => {
    vi.useFakeTimers();
    const { unmount } = mountSession();
    await settle();

    unmount();

    await act(async () => {
      vi.advanceTimersByTime(EXPIRES_IN * 1000);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("reschedules rather than accumulating a timer per refresh", async () => {
    vi.useFakeTimers();
    mountSession();
    await settle();

    const due = EXPIRES_IN * 1000 - REFRESH_SKEW_MS;

    // Three windows, three refreshes. An orphaned timer from the previous grant
    // would fire inside the same window and make this four or more.
    for (let window = 0; window < 3; window += 1) {
      await act(async () => {
        vi.advanceTimersByTime(due);
      });
    }

    expect(refresh).toHaveBeenCalledTimes(4);
  });
});

describe("SessionProvider — the token store", () => {
  it("reflects a refresh started outside React", async () => {
    const { result } = mountSession();
    await waitFor(() => expect(result.current.status).toBe("authenticated"));

    // What the fetcher's reactive 401 does: it rotates the token through the
    // mutex, with no React involved. A `useEffect` mirror would render the old
    // token for a paint; the store subscription reflects it in the same commit.
    act(() => {
      applySessionGrant(grant("usr_rotated"));
    });

    expect(result.current.session?.userId).toBe("usr_rotated");
  });

  it("drops to anonymous when the session is cleared from outside", async () => {
    const { result } = mountSession();
    await waitFor(() => expect(result.current.status).toBe("authenticated"));

    act(() => {
      clearSession();
    });

    expect(result.current.status).toBe("anonymous");
    expect(result.current.session).toBeNull();
  });

  it("clears every query family and cancels late responses when the session is cleared from outside", async () => {
    // The path `signOut` does not take: a second 401 after a retry, or a refresh
    // the mutex refused. Both call `clearSession` from outside React, and neither
    // touches the query cache — so without the subscription this provider makes,
    // the user menu keeps showing the address of a session that is already over.
    let client: QueryClient | null = null;

    function CaptureClient() {
      const queryClient = useQueryClient();
      useEffect(() => {
        client = queryClient;
      }, [queryClient]);
      return null;
    }

    const { result } = renderHook(() => useSession(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <Wrapper>
          <CaptureClient />
          {children}
        </Wrapper>
      ),
    });
    await waitFor(() => expect(result.current.status).toBe("authenticated"));

    client!.setQueryData(ME_QUERY_KEY, { email: "ada@example.com", workspaces: [] });
    const workspaceKeys = [
      ["endpoints"],
      ["deliveries"],
      ["analytics"],
      ["alert-rules"],
      ["alert-notifications"],
      ["members"],
      ["api-keys"],
      ["invitations"],
      ["audit"],
    ];
    for (const key of workspaceKeys) client!.setQueryData(key, "departing session data");
    let release!: (value: string) => void;
    let requestSignal: AbortSignal | undefined;
    const response = new Promise<string>((resolve) => {
      release = resolve;
    });
    const lateKey = ["deliveries", "late-response"];
    const pending = client!
      .fetchQuery({
        queryKey: lateKey,
        queryFn: ({ signal }) => {
          requestSignal = signal;
          return response;
        },
      })
      .catch((cause: unknown) => cause);

    act(() => {
      clearSession();
    });

    // Deleted, not invalidated: invalidation keeps serving the stale row until a
    // refetch lands, and there is no token left to refetch with.
    expect(client!.getQueryData(ME_QUERY_KEY)).toBeUndefined();
    for (const key of workspaceKeys) expect(client!.getQueryData(key)).toBeUndefined();
    expect(requestSignal?.aborted).toBe(true);
    await act(async () => {
      release("late departing session data");
      await pending;
    });
    expect(client!.getQueryData(lateKey)).toBeUndefined();
    expect(result.current.status).toBe("anonymous");
  });

  it("puts nothing token-derived into a server render", () => {
    // Module scope is per *process* on the server, so a `getServerSnapshot` that
    // read the token store would put whatever token this process last handled
    // into the next visitor's HTML. The seeded grant below must be invisible to
    // `renderToString` — which is also why the store's setter throws on the
    // server, making this state of affairs unreachable outside a test like this.
    applySessionGrant(grant("usr_leaked"));

    function SessionProbe() {
      const { session } = useSession();
      return <span>{session?.userId ?? "nobody"}</span>;
    }

    const html = renderToString(
      <QueryProvider>
        <SessionProvider>
          <SessionProbe />
        </SessionProvider>
      </QueryProvider>,
    );

    expect(html).toContain("nobody");
    expect(html).not.toContain("usr_leaked");
  });
});

describe("SessionProvider — signOut", () => {
  it("revokes at the BFF, drops the token and empties the query cache", async () => {
    let client: QueryClient | null = null;

    function CaptureClient() {
      const queryClient = useQueryClient();
      // In an effect rather than during render: a render can be discarded, and
      // this handle is only wanted for a tree that actually mounted.
      useEffect(() => {
        client = queryClient;
      }, [queryClient]);
      return null;
    }

    const { result } = renderHook(() => useSession(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <Wrapper>
          <CaptureClient />
          {children}
        </Wrapper>
      ),
    });
    await waitFor(() => expect(result.current.status).toBe("authenticated"));

    // Everything cached was read with the departing user's token; leaving it
    // behind is how the next person at this keyboard reads it out of a render.
    // `ME_QUERY_KEY` is in the list on purpose: identity is a cached query now,
    // so "the user menu forgets who was here" and "the cache is emptied" are the
    // same sentence, and a `clear()` that started sparing the session namespace
    // would leave the departed user's address on screen.
    client!.setQueryData(["endpoints"], "seeded");
    client!.setQueryData(ME_QUERY_KEY, { email: "ada@example.com", workspaces: [] });

    await act(async () => {
      await result.current.signOut();
    });

    expect(logout).toHaveBeenCalledTimes(1);
    expect(client!.getQueryData(["endpoints"])).toBeUndefined();
    expect(client!.getQueryData(ME_QUERY_KEY)).toBeUndefined();
    expect(result.current.status).toBe("anonymous");
    expect(result.current.session).toBeNull();
    expect(result.current.isSigningOut).toBe(true);
  });

  it("keeps the session and rethrows when the revoke request never arrives", async () => {
    // The tempting behaviour is to sign out locally anyway — the person did
    // click "log out". It is the wrong one, and this is the test that pins it:
    // both cookies are httpOnly, so only the BFF route can clear them, and a
    // request that never arrived cleared nothing. Reporting success would leave
    // a live seven-day refresh token in a browser whose user believes they are
    // signed out — on a shared machine, that is the whole risk in one step.
    logout.mockRejectedValue(new AppError("network", "unreachable"));

    const { result } = mountSession();
    await waitFor(() => expect(result.current.status).toBe("authenticated"));

    await act(async () => {
      await expect(result.current.signOut()).rejects.toThrow();
    });

    expect(result.current.status).toBe("authenticated");
    expect(result.current.session).not.toBeNull();
    expect(result.current.isSigningOut).toBe(false);
  });
});

describe("SessionProvider — beginSession", () => {
  it("clears the previous logout intent when a new session begins", async () => {
    const { result } = mountSession();
    await waitFor(() => expect(result.current.status).toBe("authenticated"));
    await act(async () => result.current.signOut());
    expect(result.current.isSigningOut).toBe(true);

    act(() => {
      result.current.beginSession({ accessToken: token("usr_fresh"), expiresIn: EXPIRES_IN });
    });

    expect(result.current.status).toBe("authenticated");
    expect(result.current.isSigningOut).toBe(false);
  });

  it("adopts a grant handed back by login without waiting for a refresh", async () => {
    refresh.mockRejectedValue(new AppError("auth", "no cookie", { status: 401 }));

    const { result } = mountSession();
    await waitFor(() => expect(result.current.status).toBe("anonymous"));

    act(() => {
      result.current.beginSession({ accessToken: token("usr_fresh"), expiresIn: EXPIRES_IN });
    });

    // The grant names nobody, so the identity is whatever the `/me` query holds
    // — which is the point: a token adopted here is a session immediately, and
    // its labels follow one round-trip later rather than being carried in.
    expect(result.current.status).toBe("authenticated");
    expect(result.current.session?.userId).toBe("usr_fresh");
  });
});

describe("useSession", () => {
  it("throws a named error when used outside the provider", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    function Orphan() {
      useSession();
      return null;
    }

    expect(() => render(<Orphan />)).toThrow(/useSession must be used inside <SessionProvider>/);

    consoleError.mockRestore();
  });
});
