import type { Metadata } from "next";

import { RegisterScreen } from "@/features/auth/components/register-screen";

import { readNextParam, type AuthSearchParams } from "../next-param";

/**
 * Kept out of the index for the same two reasons as `/login` — `?next=` is a
 * crawl trap that publishes internal path shapes, and an indexed credential form
 * is a phishing clone's target. The marketing tree owns acquisition; this is the
 * page it sends people to, not one search should find on its own.
 */
export const metadata: Metadata = {
  title: "Create a workspace",
  robots: { index: false, follow: false },
};

export default async function RegisterPage({ searchParams }: { searchParams: AuthSearchParams }) {
  // Carried through registration so someone who deep-linked into the console,
  // got bounced to `/login` and then discovered they had no account still lands
  // where they were going. The mutation re-checks it before redirecting.
  return <RegisterScreen next={await readNextParam(searchParams)} />;
}
