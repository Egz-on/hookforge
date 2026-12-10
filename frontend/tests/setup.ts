import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";

import { resetAlertNotificationStore } from "@/mocks/fixtures/alert-notifications";
import { resetAlertRuleStore } from "@/mocks/fixtures/alert-rules";
import { resetApiKeyStore } from "@/mocks/fixtures/api-keys";
import { resetAuditLogStore } from "@/mocks/fixtures/audit-logs";
import { resetDeliveryStore } from "@/mocks/fixtures/deliveries";
import { resetEndpointStore } from "@/mocks/fixtures/endpoints";
import { resetEventStore } from "@/mocks/fixtures/events";
import { resetInvitationStore } from "@/mocks/fixtures/invitations";
import { resetAuthStore } from "@/mocks/fixtures/users";
import { server } from "@/mocks/node";
import { resetSessionState } from "@/mocks/session-handlers";

/**
 * One mock source, three consumers: `next dev` and Storybook run MSW in a
 * worker, the unit suite runs the same handlers in this node server. A test and
 * a story therefore never disagree about what the API returns.
 */
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));

afterEach(() => {
  server.resetHandlers();
  cleanup();
});

afterAll(() => server.close());

/**
 * Node ≥ 24 ships its own `localStorage` global, and it is an accessor that
 * throws unless the process was started with `--localstorage-file`. Being a
 * global, it *shadows* the working one jsdom puts on `window` — so every call
 * lands in the `catch` branch that exists for private-mode browsers, and a
 * persistence test passes while exercising a permanent no-op.
 *
 * jsdom's `sessionStorage` is a real `Storage` with the same semantics, so it
 * stands in. `sessionStorage` is not shadowed; only `localStorage` is.
 */
const localStorageWorks = (() => {
  try {
    globalThis.localStorage.setItem("__probe__", "1");
    globalThis.localStorage.removeItem("__probe__");
    return true;
  } catch {
    return false;
  }
})();

if (!localStorageWorks) {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: window.sessionStorage,
  });
}

// Otherwise a preference written by one test is still set for the next one.
afterEach(() => localStorage.clear());

/**
 * Same reason, for the other piece of shared document state. The a11y helper
 * hands back a restore thunk that call sites invoke *after* the assertion, so a
 * failing axe check leaks its theme into every later test in the file — one real
 * failure becomes a cascade against state nobody set on purpose.
 */
afterEach(() => {
  delete document.documentElement.dataset.theme;
  // The theme stampers write both halves; resetting only one would leave the
  // other as exactly the cross-test residue this hook exists to prevent.
  document.documentElement.style.removeProperty("color-scheme");
});

// jsdom implements neither, and Radix/our own primitives probe both.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}

if (!window.ResizeObserver) {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

/**
 * jsdom has no layout, so it ships no `scrollIntoView` at all — and every list
 * that moves a highlight with the arrow keys calls it (cmdk's palette, Radix's
 * menus). Without the stub the failure is a `TypeError` from inside a library,
 * which reads as a broken component rather than a missing browser API.
 */
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

/**
 * The mock backend keeps its users, and the BFF stand-in its cookie, in module
 * state — which is per test *file* under Vitest's isolation, so it only bites a
 * file with two auth tests in it. Resetting here rather than in each of those
 * files means the next one to be written cannot forget: a test that registers
 * `user@example.com` must not decide whether the one after it sees a 409.
 */
afterEach(() => {
  resetAuthStore();
  resetSessionState();
  // Phase 3 made the endpoint, delivery and idempotency fixtures writable, which
  // gives them the same hazard: a test that registers an endpoint or spends an
  // idempotency key must not decide what the next one sees.
  resetEndpointStore();
  resetDeliveryStore();
  resetEventStore();
  // Phase 4's stores: the rule directory is written by CRUD tests, and replay
  // writes the delivery store above; the notification ledger only ever resets.
  resetAlertRuleStore();
  resetAlertNotificationStore();
  // Phase 6's stores. Memberships are deliberately NOT a separate reset: they
  // live inside the auth store, and `resetAuthStore()` above already restores
  // the pristine seeded directory — a second reset would be two owners of one
  // invariant.
  resetInvitationStore();
  resetAuditLogStore();
  resetApiKeyStore();
});
