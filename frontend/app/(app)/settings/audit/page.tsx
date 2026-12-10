import type { Metadata } from "next";
import { Suspense } from "react";

import { SkeletonPanel } from "@/components/feedback/skeleton-block";

import { AuditScreen } from "./audit-screen";

export const metadata: Metadata = { title: "Audit log" };

/**
 * The route. A server component whose entire job is the title and the boundary —
 * everything that reads a context, a query or the URL is in `AuditScreen`.
 *
 * The `<Suspense>` is not decoration: `AuditScreen` reads the URL-synced
 * filters through `useSearchParams()`, and Next requires a boundary above any
 * client component that does. The `(app)` layout is `force-dynamic` so this
 * never actually suspends in production — the boundary is what keeps a future
 * static render from failing the build instead of degrading.
 */
export default function AuditPage() {
  return (
    <Suspense fallback={<SkeletonPanel rows={6} />}>
      <AuditScreen />
    </Suspense>
  );
}
