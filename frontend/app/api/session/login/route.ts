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
 * `POST /api/session/login` — the browser's only way to a session.
 *
 * The backend hands back both tokens in the JSON body. This handler is the point
 * where they separate for good: the refresh token becomes an `httpOnly` cookie
 * that no script will ever read, and only the access token continues to the
 * browser. The response is checked for that in `session-cookies.test.ts` — the whole
 * token-storage argument of this phase is one `Set-Cookie` and one omission.
 */

const bodySchema = z.object({
  email: z.string().min(1),
  password: z.string().min(1),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = guardSameOrigin(request);
  if (rejected) return rejected;

  const parsed = bodySchema.safeParse(await readJson(request));
  if (!parsed.success) {
    return sessionError(400, "An email and a password are required.", "invalid_request");
  }

  const result = await callBackend(request, AUTH_PATHS.login, {
    body: { email: parsed.data.email, password: parsed.data.password },
  });

  if (!result.ok) return passThroughFailure(result);

  const tokens = parseTokenResponse(result.body);
  if (tokens === null) {
    return sessionError(
      502,
      "The Hookforge API returned an unreadable token.",
      "upstream_contract",
    );
  }

  // Just the grant. The token names no user — `sub`, `jti`, `type`, `iat`, `exp`
  // and nothing else — and this route used to answer that by echoing back the
  // address the user had just typed. `GET /api/session/me` asks the backend
  // instead, so nothing here has to guess who signed in.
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
