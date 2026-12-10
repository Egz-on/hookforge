import type { Metadata } from "next";

import { MembersScreen } from "./members-screen";

export const metadata: Metadata = { title: "Members" };

/**
 * Metadata and mounting, nothing else. No `Suspense` boundary, deliberately:
 * the screen reads no search params — invitations and removals are
 * row-initiated dialogs, not URL-addressed panels — so there is nothing here
 * that could suspend a static render.
 */
export default function MembersPage() {
  return <MembersScreen />;
}
