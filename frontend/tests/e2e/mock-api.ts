import type { Page } from "@playwright/test";
import { setupServer } from "msw/node";

import { resetAlertNotificationStore } from "@/mocks/fixtures/alert-notifications";
import { resetAlertRuleStore } from "@/mocks/fixtures/alert-rules";
import { resetApiKeyStore } from "@/mocks/fixtures/api-keys";
import { resetAuditLogStore } from "@/mocks/fixtures/audit-logs";
import { resetDeliveryStore } from "@/mocks/fixtures/deliveries";
import { resetEndpointStore } from "@/mocks/fixtures/endpoints";
import { resetEventStore } from "@/mocks/fixtures/events";
import { resetInvitationStore } from "@/mocks/fixtures/invitations";
import { handlers } from "@/mocks/handlers";

/**
 * MSW for the e2e run.
 *
 * The app's own worker only starts in development (`app/(console)/mock-provider.tsx`
 * folds it out of a production bundle), and these specs deliberately run against
 * a production build — so the fixtures have to be served from outside the page.
 *
 * Rather than hand-write a second set of fake responses, the *same* handler
 * module is mounted in this Node process and Playwright's interceptor is bridged
 * into it: the browser's request is replayed with `fetch` here, MSW answers it,
 * and the answer is handed back to the page. One fixture source still, whichever
 * transport asks.
 */

const server = setupServer(...handlers);

/** Only `/api/v1` is redirected here; the page's own assets must load normally. */
const API_GLOB = "**/api/v1/**";

/** Hop-by-hop headers describe the Node response, not the payload the page should see. */
const DROPPED_HEADERS = new Set(["content-encoding", "content-length", "transfer-encoding"]);

/**
 * Phase 3 made the endpoint, delivery and idempotency fixtures writable, and a
 * Playwright worker runs many files in one process — so a spec that registers an
 * endpoint or fires a test event would otherwise decide what the next file sees.
 *
 * The auth directory is pointedly **not** reset here, for the reason `auth.ts`
 * records: token rotation is only observable against a store that keeps its
 * history, and every spec mints its own account anyway.
 */
export function resetMockData(): void {
  resetEndpointStore();
  resetDeliveryStore();
  resetEventStore();
  resetAlertRuleStore();
  resetAlertNotificationStore();
  // Phase 6's stores — but NOT the auth directory, which memberships live in.
  // The invariant above holds: accounts (and now memberships) minted by one
  // spec must survive into the next file, or token rotation stops being
  // observable. Every spec that needs a membership mints its own anyway.
  resetInvitationStore();
  resetAuditLogStore();
  resetApiKeyStore();
}

export function startMockApi(): void {
  resetMockData();

  // This server sees every fetch the test process makes, and only the ones the
  // page asked for are its business — so everything else is bypassed. `/api/v1`
  // is the exception: an uncovered API path there means the fixtures and the app
  // have drifted, which is the failure this whole harness exists to surface.
  server.listen({
    onUnhandledRequest(request, print) {
      if (new URL(request.url).pathname.startsWith("/api/v1")) print.error();
    },
  });
}

export function stopMockApi(): void {
  server.close();
}

/**
 * Routes the page's API calls through the fixtures and reports what was asked
 * for, so a spec can assert the app really did request the contract path rather
 * than rendering something it had baked in.
 */
export async function routeApiThroughMsw(page: Page): Promise<string[]> {
  const requested: string[] = [];

  await page.route(API_GLOB, async (route) => {
    const request = route.request();
    requested.push(request.url());

    // Only the headers a handler could plausibly branch on are replayed: the
    // rest of the browser's set (`host`, `sec-*`, `content-length`) describes a
    // hop that is not happening here, and undici rejects some of them outright.
    //
    // `authorization` and `x-workspace-id` joined the set in Phase 6, and their
    // absence was invisible for three phases before it: no data-plane handler
    // ever read a bearer, so dropping it cost nothing — until the tenancy
    // routes ran the real 401 → 404 → 403 chain and every one of them answered
    // 401 to a request whose token this bridge had silently eaten. The symptom
    // was spectacular: 401 → BFF refresh (which *succeeded* — the session was
    // fine) → retry → 401 again → `clearSession()` → a signed-in user bounced
    // to /login mid-click, on every phase-6 screen.
    const forwarded = request.headers();
    const response = await fetch(request.url(), {
      method: request.method(),
      headers: {
        ...(forwarded.accept ? { accept: forwarded.accept } : null),
        ...(forwarded["content-type"] ? { "content-type": forwarded["content-type"] } : null),
        ...(forwarded.authorization ? { authorization: forwarded.authorization } : null),
        ...(forwarded["x-workspace-id"] ? { "x-workspace-id": forwarded["x-workspace-id"] } : null),
      },
      body: request.postData() ?? undefined,
    });

    const headers: Record<string, string> = {};
    for (const [name, value] of response.headers.entries()) {
      if (!DROPPED_HEADERS.has(name.toLowerCase())) headers[name] = value;
    }

    await route.fulfill({ status: response.status, headers, body: await response.text() });
  });

  return requested;
}
