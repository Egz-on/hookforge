import type { Metadata } from "next";
import { Suspense } from "react";

import { SkeletonPanel } from "@/components/feedback/skeleton-block";

import { EndpointsScreen } from "./endpoints-screen";

export const metadata: Metadata = { title: "Endpoints" };

/**
 * The route. A server component whose entire job is the title and the boundary —
 * everything that reads a context, a query or the URL is in `EndpointsScreen`.
 *
 * The `<Suspense>` is not decoration: `EndpointsScreen` calls
 * `useSearchParams()` (the ⌘K palette reaches it through `?panel=`), and Next
 * requires a boundary above any client component that does. The `(app)` layout
 * is `force-dynamic` so this never actually suspends in production — the
 * boundary is what keeps a future static render from failing the build instead
 * of degrading.
 */
export default function EndpointsPage() {
  return (
    <Suspense fallback={<SkeletonPanel rows={5} />}>
      <EndpointsScreen />
    </Suspense>
  );
}
