"use client";

import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback } from "react";

import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { LOGIN_PATH } from "@/lib/utils/next-path";

import { useSession } from "../providers/session-provider";

export interface LogoutMutation {
  logout(): void;
  isPending: boolean;
}

/**
 * Logging out.
 *
 * The work is `signOut` on the session provider — BFF revoke, in-memory token
 * dropped, query cache emptied — and this adds the navigation and the one thing
 * a sign-out must never get wrong: it only claims to have happened when it did.
 *
 * A mutation rather than a plain handler because the failure has to go somewhere
 * and TanStack already owns that plumbing (`onError`, and `retry: false` by
 * default — a re-sent revoke would be a second request for a token the first one
 * already destroyed).
 */
export interface UseLogoutOptions {
  /**
   * Called when the revoke did not happen, before the toast. The caller may have
   * put itself into a "leaving" state on the way in — this is what tells it the
   * departure was cancelled and the session is still live.
   */
  onFailure?: () => void;
}

export function useLogout({ onFailure }: UseLogoutOptions = {}): LogoutMutation {
  const router = useRouter();
  const { signOut } = useSession();
  const reportFailure = useErrorToast();

  const { mutate, isPending } = useMutation({
    mutationFn: () => signOut(),
    // `onSuccess`, not `onSettled`. Both cookies are httpOnly, so only the BFF
    // can clear them — a rejected `signOut` means the request never arrived and
    // the session is still live on the server *and* in this browser. Navigating
    // to `/login` there would report a sign-out that did not happen, and the
    // gate (which reads the still-present hint cookie) would bounce the user
    // back to the console anyway. Staying put and saying so is the honest answer.
    onSuccess: () => router.replace(LOGIN_PATH),
    onError: (cause) => {
      onFailure?.();
      reportFailure(cause, "Could not sign out");
    },
  });

  const logout = useCallback(() => mutate(), [mutate]);

  return { logout, isPending };
}
