import type { Metadata } from "next";
import { Suspense } from "react";

import { SkeletonPanel } from "@/components/feedback/skeleton-block";

import { DeliveriesScreen } from "./deliveries-screen";

export const metadata: Metadata = { title: "Deliveries" };

/**
 * The route. The `<Suspense>` is required rather than defensive: the filters are
 * read from the URL with `useSearchParams()`, and Next demands a boundary above
 * any client component that calls it — without one, a build that ever prerenders
 * this route fails outright instead of falling back.
 */
export default function DeliveriesPage() {
  return (
    <Suspense fallback={<SkeletonPanel rows={8} header={false} />}>
      <DeliveriesScreen />
    </Suspense>
  );
}
