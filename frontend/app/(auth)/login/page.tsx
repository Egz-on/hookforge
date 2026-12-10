import type { Metadata } from "next";

import { LoginScreen } from "@/features/auth/components/login-screen";

import { readNextParam, type AuthSearchParams } from "../next-param";

/**
 * `noindex, nofollow`, and it is a decision rather than boilerplate.
 *
 * Two reasons, both concrete. `?next=` makes an unbounded number of distinct
 * URLs for one page, so a crawler that follows them indexes the same form
 * hundreds of times — and each indexed copy publishes an internal path shape
 * (`/login?next=/deliveries/dlv_9f2c41`) that nothing outside the console should
 * be advertising. Second, an indexed sign-in page is the surface a phishing
 * clone competes against: there is no search query this page deserves to win,
 * and every one it does win is one a lookalike can outbid.
 *
 * `follow: false` costs nothing here — the only links out are to `/register` and
 * back, both of which say the same.
 */
export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

export default async function LoginPage({ searchParams }: { searchParams: AuthSearchParams }) {
  // Sanitised here, and again in the mutation before it redirects. The value is
  // attacker-supplied by construction — anyone can hand a user a link carrying
  // their own — and it is interpolated into the register link on the way past.
  return <LoginScreen next={await readNextParam(searchParams)} />;
}
