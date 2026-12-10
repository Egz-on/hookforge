import type { Metadata } from "next";
import { Suspense } from "react";

import { SkeletonPanel } from "@/components/feedback/skeleton-block";

import { AlertsScreen } from "./alerts-screen";

export const metadata: Metadata = { title: "Alerts" };

/**
 * The route. A server component whose entire job is the title and the boundary
 * — everything that reads a context, a query or the URL is in `AlertsScreen`.
 *
 * The `<Suspense>` is not decoration: `AlertsScreen` calls `useSearchParams()`
 * (the create dialog is reachable through `?panel=new`), and Next requires a
 * boundary above any client component that does. The `(app)` layout is
 * `force-dynamic` so this never actually suspends in production — the boundary
 * is what keeps a future static render from failing the build instead of
 * degrading.
 */
export default function AlertsPage() {
  return (
    <Suspense fallback={<SkeletonPanel rows={5} />}>
      <AlertsScreen />
    </Suspense>
  );
}
