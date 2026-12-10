"use client";

import { use, type ReactNode } from "react";

/**
 * Starts the MSW service worker so `next dev` shows fixture data with no backend
 * running — the same handlers Vitest and Storybook use, so the three never
 * disagree about what the API returns.
 *
 * It lives in `app/` rather than in `features/_mock/` because the composition
 * root is the only layer the dependency rule lets import `mocks/`: a feature
 * that could reach the mock source would be a feature that can fake its own
 * data. Deciding *whether* to fake is a wiring concern, and this is the wiring.
 */

/**
 * A literal comparison, not a variable, so the bundler can fold it: in a
 * production build the branch below is statically false, the dynamic `import()`
 * is dropped with it, and neither MSW nor the fixtures reach the client bundle.
 */
const MOCKING_ENABLED = process.env.NODE_ENV === "development";

/**
 * Module scope, so the worker is started once per document rather than once per
 * render — `use()` needs the *same* promise back on every attempt or it would
 * suspend forever. `typeof window` guards the SSR pass: `setupWorker` throws
 * outside a browser, and the module that calls it must not even be loaded there.
 *
 * A rejection stays cached too, and it has to: `use()` only throws to the error
 * boundary when it is handed back the SAME rejected promise. Clearing the slot
 * inside the promise's own `.catch` gives every React retry render a fresh
 * *pending* promise, which suspends again instead of surfacing the error — an
 * infinite register/reject loop that hammers `worker.start()` and never renders
 * the boundary (measured: 102 attempts in 1.5s, then a misleading internal
 * React error). Making "Try again" a real retry is the boundary's job, via
 * `resetWorkerRegistration` below.
 */
let workerReady: Promise<void> | null = null;

/**
 * The error boundary's reset path calls this before `reset()`, so "Try again"
 * re-registers the worker instead of replaying the cached rejection. In a
 * production build `MOCKING_ENABLED` folds to false and this is a dead store.
 */
export function resetWorkerRegistration(): void {
  workerReady = null;
}

function startWorker(): Promise<void> {
  if (!MOCKING_ENABLED || typeof window === "undefined") return Promise.resolve();

  workerReady ??= import("@/mocks/browser")
    // `bypass` rather than `warn`: everything Next itself asks for in dev (HMR,
    // RSC payloads, fonts) is unhandled by design, and warning on each one
    // buries the requests that actually matter.
    .then(({ worker }) => worker.start({ onUnhandledRequest: "bypass" }))
    .then(() => undefined);

  return workerReady;
}

/**
 * Deliberately not wrapped in a `<Suspense>` boundary. A fallback would blank
 * the page while the worker registers; with no boundary the already-rendered
 * server HTML stays on screen and only *hydration* waits — which is the gate we
 * actually want, since nothing can fetch before it hydrates. On the server the
 * promise is already settled, so the render is unaffected either way.
 */
export function MockProvider({ children }: { children: ReactNode }) {
  if (!MOCKING_ENABLED) return children;

  // Suspends until the worker controls the page. Rendering children first would
  // let a query fire into the real network during the registration handshake —
  // the one request that escapes is always the one being debugged.
  use(startWorker());
  return children;
}
