import type { Metadata } from "next";

import { EndpointDetailScreen } from "./endpoint-detail-screen";

/**
 * A generic title rather than the endpoint's URL.
 *
 * Deriving it would mean fetching the endpoint on the server, and this route
 * cannot: the bearer that authorises the read lives in browser memory, where a
 * server render has no reach. Putting the id in the title instead would leak a
 * workspace identifier into browser history and tab titles for no reader's
 * benefit.
 */
export const metadata: Metadata = { title: "Endpoint" };

export default async function EndpointDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return <EndpointDetailScreen id={id} />;
}
