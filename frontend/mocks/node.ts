import { setupServer } from "msw/node";

import { handlers } from "./handlers";
import { sessionHandlers } from "./session-handlers";

/**
 * The Vitest half of the mock source. `tests/setup.ts` starts it with
 * `onUnhandledRequest: "error"`, so a request the handlers do not cover fails the
 * test rather than escaping to a real network.
 *
 * `sessionHandlers` are added *here only*. They fake `app/api/session/*`, which
 * in a Vitest run does not exist — there is no Next server for a relative fetch
 * to reach — but in `next dev` and in the e2e build is a real route handler
 * holding a real cookie. Registering them in the browser worker would shadow that
 * handler and quietly un-test the one thing this phase is about.
 */
export const server = setupServer(...handlers, ...sessionHandlers);
