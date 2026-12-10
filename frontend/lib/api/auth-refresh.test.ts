import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getAccessToken, resetAccessGrantForTests, setAccessGrant } from "./access-token";
import {
  getFreshAccessToken,
  resetRefreshStateForTests,
  subscribeToSessionCleared,
} from "./auth-refresh";
import { ApiError, AppError } from "./errors";
import type { SessionGrantDto } from "./schemas/auth";
import { sessionRefresh } from "./session-client";

/**
 * The mutex, on its own.
 *
 * `fetcher.test.ts` proves the handshake end to end through MSW; this file
 * isolates the one invariant that handshake rests on. Every `/auth/refresh`
 * rotates the cookie and kills the token it was given, so a second overlapping
 * refresh presents a token the first already rotated away — which the backend
 * reads as a replayed (stolen) token and answers by revoking *every* session the
 * user has. One tab loading three queries against a stale access token is enough
 * to trigger it, and the symptom is a user logged out mid-session for no reason
 * they can see.
 *
 * Stubbing `session-client` rather than MSW is deliberate here: the assertion is
 * a *call count* against a refresh that has not answered yet, and a stub is the
 * only way to hold one open indefinitely without a timer deciding the outcome.
 */

vi.mock("./session-client", () => ({ sessionRefresh: vi.fn() }));

const refresh = vi.mocked(sessionRefresh);

function grant(accessToken: string): SessionGrantDto {
  return { accessToken, expiresIn: 900 };
}

/** A refresh that never settles until the test says so — the "slow" in slow stub. */
function held(): { promise: Promise<SessionGrantDto>; settle: (value: SessionGrantDto) => void } {
  let settle!: (value: SessionGrantDto) => void;
  const promise = new Promise<SessionGrantDto>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

beforeEach(() => {
  // Both are module singletons. A leaked in-flight promise would make the next
  // test observe the previous one's refresh, and a leaked grant would let a test
  // that never signed in read a token.
  resetRefreshStateForTests();
  resetAccessGrantForTests();
  // `restoreMocks` in `vitest.config.ts` restores *spies*; a `vi.fn()` living in
  // a module factory is not one, so its call count would accumulate across the
  // file and "exactly one refresh" would quietly become "at least one".
  refresh.mockReset();
});

describe("getFreshAccessToken — single flight", () => {
  it("collapses five concurrent callers into one refresh and one token", async () => {
    const exchange = held();
    refresh.mockImplementation(() => exchange.promise);

    const callers = Array.from({ length: 5 }, () => getFreshAccessToken());

    // Asserted *before* the exchange settles: the `??=` assignment is
    // synchronous, so callers two through five must already have found the
    // promise rather than started their own.
    expect(refresh).toHaveBeenCalledTimes(1);

    exchange.settle(grant("rotated-token"));
    const tokens = await Promise.all(callers);

    expect(refresh).toHaveBeenCalledTimes(1);
    // One shared token, not five that merely happen to be equal — every waiter
    // retries against the same rotation.
    expect(new Set(tokens)).toEqual(new Set(["rotated-token"]));
    expect(getAccessToken()).toBe("rotated-token");
  });

  it("releases the slot so a later caller refreshes again", async () => {
    refresh
      .mockResolvedValueOnce(grant("first-token"))
      .mockResolvedValueOnce(grant("second-token"));

    expect(await getFreshAccessToken()).toBe("first-token");
    // The `finally` is what makes this pass. Without it the first refresh would
    // be cached forever and the session would expire fifteen minutes later while
    // the app kept handing out the token it already had.
    expect(await getFreshAccessToken()).toBe("second-token");

    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("releases the slot after a failure too", async () => {
    refresh
      .mockRejectedValueOnce(
        new AppError("network", "The app could not reach its session service."),
      )
      .mockResolvedValueOnce(grant("recovered-token"));

    await expect(getFreshAccessToken()).rejects.toBeInstanceOf(AppError);
    // A dropped connection must not wedge the mutex shut: the retry after the
    // wifi comes back is the whole reason a network failure is survivable.
    expect(await getFreshAccessToken()).toBe("recovered-token");
  });
});

/* -------------------------------------------------------------------------- */
/* The half of the mutex the module scope cannot reach: the tab next door       */
/* -------------------------------------------------------------------------- */

/**
 * The in-flight promise above is module scope, i.e. per *document*. It serialises
 * the three queries in one tab and does nothing whatsoever about the second one.
 *
 * That gap is not small. Two documents booting together — a restored window, a
 * duplicated tab, two bookmarks — both find no access token in memory and both
 * refresh, and both present the *same* `hf_rt`, because neither response's
 * `Set-Cookie` has landed yet. The second is a replayed refresh token by the
 * backend's definition, and its theft response is `revoke_all_for_user`: both
 * tabs, every other device, signed out of a session that was perfectly valid.
 *
 * `navigator.locks` is the browser's own origin-wide mutex and jsdom ships none,
 * so the Lock Manager below is a stub — installed inside this block only. Making
 * it global would break the single-flight tests above, whose "asserted before the
 * exchange settles" depends on `sessionRefresh` being called synchronously.
 */

/** Shared by every document on the origin, which is the entire point: the string *is* the contract. */
const REFRESH_LOCK = "hf.session.refresh";

function installLockManager() {
  const events: string[] = [];
  // One exclusive lock per name, granted the way the real Lock Manager grants
  // them: a second request waits for the first callback's promise to settle.
  let queue = Promise.resolve();

  const request = vi.fn((name: string, callback: () => unknown) => {
    const granted = queue.then(async () => {
      events.push(`acquire:${name}`);
      try {
        return await callback();
      } finally {
        events.push(`release:${name}`);
      }
    });
    // Absorbed on the queue only — a rejected callback releases the lock rather
    // than wedging it shut for everyone behind it, and the caller still sees the
    // rejection through `granted`.
    queue = granted.then(
      () => undefined,
      () => undefined,
    );
    return granted;
  });

  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });

  return { request, events };
}

/** jsdom's own state, and the one every other test in this file runs in. */
function removeLockManager(): void {
  Reflect.deleteProperty(navigator, "locks");
}

/** A macrotask, so every queued microtask has run: the stub's queue is promises all the way down. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("getFreshAccessToken — the cross-document lock", () => {
  afterEach(removeLockManager);

  it("runs the exchange inside the origin-wide lock", async () => {
    const locks = installLockManager();
    refresh.mockImplementation(async () => {
      locks.events.push("refresh");
      return grant("rotated-token");
    });

    await expect(getFreshAccessToken()).resolves.toBe("rotated-token");

    // Not merely "a lock was requested": the order is the assertion, and so is
    // the name. A refresh that ran before the grant or after the release is a
    // refresh outside the lock, which is the same as no lock at all — and a lock
    // under a different name is one no other document is waiting on.
    expect(locks.events).toEqual([`acquire:${REFRESH_LOCK}`, "refresh", `release:${REFRESH_LOCK}`]);
  });

  it("holds the lock for the whole exchange, so the tab next door cannot overlap it", async () => {
    installLockManager();
    const exchange = held();
    refresh.mockImplementation(() => exchange.promise);

    const ours = getFreshAccessToken();

    // The second document, standing in for its own copy of this module. It
    // cannot see the promise above — that is the whole problem — so it queues on
    // the one thing two documents do share, the lock's name.
    const neighbour = vi.fn();
    const theirs = navigator.locks.request(REFRESH_LOCK, async () => neighbour());

    await flush();

    // Our exchange has not answered, so the cookie jar still holds the token it
    // presented. A neighbour running here would present that same token, and the
    // backend answers a replayed refresh token by revoking every session the
    // user has.
    expect(neighbour).not.toHaveBeenCalled();

    exchange.settle(grant("rotated-token"));
    await expect(ours).resolves.toBe("rotated-token");
    await theirs;

    // …and it is a queue, not a veto: the waiting document still needs an access
    // token of its own, and by now its exchange is a legitimate second rotation.
    expect(neighbour).toHaveBeenCalledTimes(1);
  });

  it("still refreshes where there is no Lock Manager at all", async () => {
    const locks = installLockManager();
    removeLockManager();

    refresh.mockResolvedValue(grant("rotated-token"));

    // jsdom, and any non-secure context: `navigator.locks` is simply absent, and
    // reaching for `.request` on it would throw before the exchange started —
    // i.e. no session would ever rehydrate. The fallback is the per-document
    // promise alone, which is the pre-existing behaviour and acceptable for the
    // same reason the cookie design assumes HTTPS: on `http://` to anything but
    // localhost the refresh token is already exposed.
    await expect(getFreshAccessToken()).resolves.toBe("rotated-token");
    expect(locks.request).not.toHaveBeenCalled();
    expect(getAccessToken()).toBe("rotated-token");
  });
});

describe("getFreshAccessToken — what a failed refresh does to the session", () => {
  it("clears the session and notifies subscribers when the cookie is dead", async () => {
    setAccessGrant({ token: "stale-token", expiresAt: Date.now() + 60_000 });
    const cleared = vi.fn();
    subscribeToSessionCleared(cleared);

    // The exact envelope the backend sends for a rotated-away refresh token,
    // handed over as an `ApiError` so the mapping in `normalizeError` is part of
    // what is being asserted rather than assumed.
    refresh.mockRejectedValue(new ApiError(401, "RevokedTokenError", "Token has been revoked"));

    const error = await getFreshAccessToken().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ kind: "auth" });
    expect(getAccessToken()).toBeNull();
    expect(cleared).toHaveBeenCalledTimes(1);
  });

  it("keeps the session when the refresh failed on the network", async () => {
    setAccessGrant({ token: "stale-token", expiresAt: Date.now() + 60_000 });
    const cleared = vi.fn();
    subscribeToSessionCleared(cleared);

    refresh.mockRejectedValue(
      new AppError("network", "The app could not reach its session service.", {
        code: "network_error",
      }),
    );

    const error = await getFreshAccessToken().catch((caught: unknown) => caught);

    expect(error).toMatchObject({ kind: "network" });
    // Signing a user out because their wifi dropped for two seconds throws away a
    // session that is still perfectly valid — and the next call refreshes anyway.
    expect(getAccessToken()).toBe("stale-token");
    expect(cleared).not.toHaveBeenCalled();
  });
});
