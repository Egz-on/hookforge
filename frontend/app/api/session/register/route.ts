import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { AUTH_PATHS } from "@/lib/api/client-config";

import {
  callBackend,
  guardSameOrigin,
  parseTokenResponse,
  passThroughFailure,
  sessionError,
} from "../backend";
import { writeSessionCookies } from "../session-cookies";

/**
 * `POST /api/session/register` — register, then log in, in one exchange.
 *
 * `POST /auth/register` answers with `{user_id, workspace_id}` and no tokens, so
 * a login has to be chained onto it. The plan put that chain in the browser; it
 * is here instead for two reasons. The password crosses the network once rather
 * than twice, and there is no window in which the account exists but the browser
 * holds nothing — a failure between the two calls would otherwise leave a user
 * staring at a register form for an account that already exists.
 *
 * `RegisterResponse`'s `{user_id, workspace_id}` is read for neither: it used to
 * be the only place in the contract that named a workspace, so this route parsed
 * it out and carried it into a cookie. `GET /api/v1/auth/me` names every
 * membership now, so the pair is checked for nothing here and the ids reach the
 * browser from the identity query instead.
 */

const bodySchema = z.object({
  email: z.string().min(1),
  password: z.string().min(1),
  workspaceName: z.string().min(1),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = guardSameOrigin(request);
  if (rejected) return rejected;

  const parsed = bodySchema.safeParse(await readJson(request));
  if (!parsed.success) {
    return sessionError(
      400,
      "An email, a password and a workspace name are required.",
      "invalid_request",
    );
  }

  const { email, password, workspaceName } = parsed.data;

  const registered = await callBackend(request, AUTH_PATHS.register, {
    body: { email, password, workspace_name: workspaceName },
  });

  if (!registered.ok) return passThroughFailure(registered);

  const authenticated = await callBackend(request, AUTH_PATHS.login, {
    body: { email, password },
  });
  if (!authenticated.ok) {
    // The account was created — the user must not be told registration failed, or
    // they will try again and hit "email already registered" for their own account.
    const response = sessionError(
      authenticated.status === 429 ? 429 : 502,
      "Your account was created, but signing in failed. Try logging in.",
      "register_login_failed",
    );

    // `Retry-After` survives the rewrite. This is the one branch that replaces the
    // backend's body instead of passing it through, and dropping the header with
    // it leaves the browser holding a 429 with no idea when to try again —
    // `parseRetryAfter` yields null, the fetcher falls back to blind jitter, and
    // the toast says "slow down for a moment" instead of naming the wait. That is
    // the exact case `BackendResult.retryAfter` is carried across the hop for, and
    // the worst one to lose it on: the account already exists.
    if (authenticated.retryAfter !== null) {
      response.headers.set("retry-after", authenticated.retryAfter);
    }

    return response;
  }

  const tokens = parseTokenResponse(authenticated.body);
  if (tokens === null) {
    return sessionError(
      502,
      "The Hookforge API returned an unreadable token.",
      "upstream_contract",
    );
  }

  const response = NextResponse.json({
    accessToken: tokens.access_token,
    expiresIn: tokens.expires_in,
  });

  writeSessionCookies(request, response, tokens.refresh_token);

  return response;
}

async function readJson(request: NextRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
