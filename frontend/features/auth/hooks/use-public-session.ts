"use client";

import { useEffect, useSyncExternalStore } from "react";

import { getAccessGrant, subscribeToAccessGrant } from "@/lib/api/access-token";
import { getFreshAccessToken } from "@/lib/api/auth-refresh";

const hasSession = () => getAccessGrant() !== null;
const serverSnapshot = () => false;

/** Checks the existing session without mounting the console's provider stack. */
export function usePublicSession(): boolean {
  const signedIn = useSyncExternalStore(subscribeToAccessGrant, hasSession, serverSnapshot);

  useEffect(() => {
    if (!hasSession()) {
      // The shared refresh restores the HttpOnly session and clears expired
      // sessions. Public navigation remains usable if the API is unavailable.
      void getFreshAccessToken().catch(() => undefined);
    }
  }, []);

  return signedIn;
}
