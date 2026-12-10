"use client";

import { LinkButton } from "@/components/ui/link-button";
import { DASHBOARD_URL } from "@/lib/marketing/content";

import { usePublicSession } from "../hooks/use-public-session";

export function MarketingAuthLinks() {
  const signedIn = usePublicSession();

  if (signedIn) {
    return (
      <LinkButton href={DASHBOARD_URL} size="sm">
        Open dashboard
      </LinkButton>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <LinkButton
        href="/login"
        variant="secondary"
        filled={false}
        size="sm"
        className="px-3 sm:px-4"
      >
        Login
      </LinkButton>
      <LinkButton href="/register" size="sm" className="px-3 sm:px-4">
        Register
      </LinkButton>
    </div>
  );
}
