import { redirect } from "next/navigation";

/**
 * `/settings` itself has no content — it is a section, not a page — so it
 * forwards to the one child every role may read. API keys rather than
 * members, because the redirect happens on the server, where the caller's
 * role is unknowable by design (the access token lives in memory, the
 * workspace selection in `localStorage`): sending everyone at an admin-gated
 * page would greet every member with a denial as their first settings screen.
 */
export default function SettingsPage(): never {
  redirect("/settings/api-keys");
}
