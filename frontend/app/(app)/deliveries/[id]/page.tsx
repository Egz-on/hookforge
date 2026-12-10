import type { Metadata } from "next";

import { DeliveryDetailScreen } from "./delivery-detail-screen";

/**
 * Generic, for the reason `endpoints/[id]/page.tsx` records: the read is
 * bearer-authorised and the bearer is in browser memory, so a server render has
 * nothing to derive a title from — and putting the id there would leak a
 * workspace identifier into browser history for no reader's benefit.
 */
export const metadata: Metadata = { title: "Delivery" };

export default async function DeliveryDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return <DeliveryDetailScreen id={id} />;
}
