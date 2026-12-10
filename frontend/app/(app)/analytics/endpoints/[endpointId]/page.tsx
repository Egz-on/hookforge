import type { Metadata } from "next";

import { EndpointAnalyticsScreen } from "./endpoint-analytics-screen";

/**
 * A generic title rather than the endpoint's URL, for the same reason the
 * endpoint detail route has one: the bearer that authorises the read lives in
 * browser memory, where a server render has no reach, and putting the id in
 * the title would leak a workspace identifier into history for nobody's
 * benefit.
 */
export const metadata: Metadata = { title: "Endpoint analytics" };

export default async function EndpointAnalyticsPage({
  params,
}: {
  params: Promise<{ endpointId: string }>;
}) {
  const { endpointId } = await params;

  return <EndpointAnalyticsScreen endpointId={endpointId} />;
}
