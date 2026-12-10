import { setupWorker } from "msw/browser";

import { handlers } from "./handlers";

/**
 * The browser half — `next dev` and Storybook. Started by the caller rather than
 * on import, because a production bundle must never register the service worker
 * and the decision belongs to the composition root.
 */
export const worker = setupWorker(...handlers);
