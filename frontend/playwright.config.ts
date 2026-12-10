import { defineConfig, devices } from "@playwright/test";

/**
 * Parsed rather than coerced: `??` only catches `null`/`undefined`, so an
 * exported-but-empty `PORT` became `0` (`next start` binds a random port the
 * base URL can never reach) and a non-numeric one became `NaN` — both surface as
 * the 180s webServer timeout below rather than as a bad `PORT`.
 */
const requestedPort = Number.parseInt(process.env.PORT ?? "", 10);
const PORT =
  Number.isInteger(requestedPort) && requestedPort > 0 && requestedPort < 65_536
    ? requestedPort
    : 3100;
const baseURL = `http://127.0.0.1:${PORT}`;

/**
 * e2e runs against a production build, not `next dev`: the no-flash theme boot
 * and the font pipeline behave differently under the dev overlay, and those are
 * two of the three things this suite exists to prove.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npm run build && npx next start --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    /**
     * The fake backend, mounted inside the Next server rather than in front of
     * the browser.
     *
     * `tests/e2e/mock-api.ts` bridges `page.route` into an `msw/node` server, and
     * that bridge can only ever see requests the *browser* makes. Phase 2's
     * traffic is not that: signing in is a POST to `/api/session/register`, whose
     * route handler then calls the Python API from Node. Playwright never sees
     * that hop, so the auth suite would need uvicorn, Postgres and Redis running
     * to assert a redirect.
     *
     * `HF_MOCK_API=1` makes `instrumentation.ts` install MSW inside the server
     * runtime instead, with the same `mocks/handlers.ts` everything else uses.
     * The BFF routes are untouched by it — they still really run, really read the
     * `hf_rt` cookie and really rotate it; only the far end is fake, which is
     * what keeps these specs a test of this repository rather than of a mock.
     *
     * `HOOKFORGE_API_URL` is pinned rather than left to its default because this
     * process inherits the developer's environment: a machine with it pointing at
     * a deployed API would have the suite registering accounts *there* the moment
     * the interceptor failed to install. Loopback turns that into a connection
     * refusal on the first test instead of a silent write to production.
     *
     * The hazard `reuseExistingServer` leaves is worth knowing before debugging a
     * failure: a `next start` already listening on this port was started without
     * either variable, so every auth spec fails against a backend that is not
     * there. Kill the stray server rather than the spec.
     *
     * `HOOKFORGE_ENABLE_LAB=1` builds the development-only `/lab` route into
     * this production build (see `next.config.ts`); the a11y, motion and
     * mock-pipeline specs need it.
     */
    env: {
      HF_MOCK_API: "1",
      HOOKFORGE_API_URL: "http://127.0.0.1:8000",
      HOOKFORGE_ENABLE_LAB: "1",
    },
  },
});
