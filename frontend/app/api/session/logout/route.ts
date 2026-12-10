import { NextResponse, type NextRequest } from "next/server";

import { AUTH_PATHS } from "@/lib/api/client-config";

import { callBackend, guardSameOrigin } from "../backend";
import { clearSessionCookies, readRefreshToken } from "../session-cookies";

/**
 * `POST /api/session/logout` — revoke, then forget.
 *
 * Always answers 204 with the cookies cleared, whatever the backend says. The
 * two halves of a logout are not equally negotiable: revoking the refresh token
 * server-side is best-effort (it may already be expired, revoked, or the API may
 * be down), but a user who clicked "Log out" must end up signed out of *this*
 * browser regardless. Surfacing an upstream failure here would leave them
 * holding a session they explicitly asked to end.
 */

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = guardSameOrigin(request);
  if (rejected) return rejected;

  const refreshToken = readRefreshToken(request);

  if (refreshToken !== null) {
    // Not awaited for its result, only for its completion: the response must not
    // race the revocation, but nothing here branches on whether it worked.
    await callBackend(request, AUTH_PATHS.logout, { body: { refresh_token: refreshToken } });
  }

  const response = new NextResponse(null, { status: 204 });
  clearSessionCookies(request, response);

  return response;
}
