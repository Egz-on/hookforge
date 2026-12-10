import type { Metadata } from "next";
import { Suspense } from "react";

import { SkeletonPanel } from "@/components/feedback/skeleton-block";

import { ApiKeysScreen } from "./api-keys-screen";

export const metadata: Metadata = { title: "API keys" };

/**
 * Server shell only: metadata and a Suspense boundary. The boundary is
 * required because the screen reads `useSearchParams()` for the `?panel=new`
 * deep link; the `(app)` layout is force-dynamic so it never actually
 * suspends — it future-proofs a static render.
 */
export default function ApiKeysPage() {
  return (
    <Suspense fallback={<SkeletonPanel rows={4} />}>
      <ApiKeysScreen />
    </Suspense>
  );
}
