import type { Metadata } from "next";

import { DashboardScreen } from "./dashboard-screen";

export const metadata: Metadata = { title: "Dashboard" };

/**
 * The authenticated landing, no longer a placeholder: the live board, the
 * tiles and the feed replaced the session prose that stood here through
 * Phase 3.
 *
 * A server component wrapping a client screen, like every routed page in the
 * console. No `Suspense` boundary, because the screen reads no search params —
 * the dashboard shows *now*, and "now" is not an address. Everything dynamic
 * about it (the overview query, the socket) lives in the screen, where hooks
 * are allowed to meet components.
 */
export default function DashboardPage() {
  return <DashboardScreen />;
}
