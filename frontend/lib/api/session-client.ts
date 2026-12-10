import { SESSION_ROUTES } from "./client-config";
import { ApiError, AppError, NO_RESPONSE, normalizeError, parseRetryAfter } from "./errors";
import { sessionGrantSchema, type SessionGrantDto } from "./schemas/auth";

/**
 * The browser's half of the BFF conversation.
 *
 * These four calls are the only ones that carry a cookie, and the only ones that
 * do not go to the backend at all: they hit this app's own route handlers, which
 * hold the refresh token so the browser never can. `credentials: "same-origin"`
 * is what attaches the cookie; nothing here can read it.
 *
 * Written against `fetch` directly rather than through `apiFetch`, for one
 * structural reason: `apiRequest` calls the refresh, so a refresh implemented in
 * terms of `apiRequest` would be a cycle — both as an import graph and as
 * behaviour (a 401 from the refresh route triggering a refresh).
 */

/**
 * A backstop against a connection that never answers, not a second opinion about
 * how long the API may take — so it must outlast the BFF's own budget. The BFF
 * gives each backend call 25s (`BACKEND_TIMEOUT_MS` in `app/api/session/backend.ts`),
 * and register makes two of them (register, then login), so anything shorter
 * would abort a cold-start sign-up the BFF was still going to complete.
 */
const SESSION_TIMEOUT_MS = 60_000;

export interface SessionCredentials {
  email: string;
  password: string;
}

export interface RegisterCredentials extends SessionCredentials {
  workspaceName: string;
}

export function sessionLogin(body: SessionCredentials): Promise<SessionGrantDto> {
  return postSession(SESSION_ROUTES.login, body);
}

/**
 * Register and log in, in one call. `POST /auth/register` returns no tokens, so
 * somebody has to chain a login onto it; doing that inside the route handler
 * means the password crosses the network once instead of twice and there is no
 * window in which the account exists but the browser is not signed in.
 */
export function sessionRegister(body: RegisterCredentials): Promise<SessionGrantDto> {
  return postSession(SESSION_ROUTES.register, body);
}

export function sessionRefresh(): Promise<SessionGrantDto> {
  return postSession(SESSION_ROUTES.refresh, undefined);
}

export async function sessionLogout(): Promise<void> {
  await send(SESSION_ROUTES.logout, undefined);
}

async function postSession(path: string, body: unknown): Promise<SessionGrantDto> {
  const { status, text } = await send(path, body);

  // An absent cookie is an expected anonymous session probe, not an HTTP error.
  // Keep the existing auth-error contract internally for the refresh state machine.
  if (path === SESSION_ROUTES.refresh && status === 204) {
    throw new AppError("auth", "No session to refresh.", { status: 401, code: "no_session" });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch (cause) {
    throw new AppError("contract", "The session service returned an unreadable response.", {
      status,
      code: "invalid_response",
      cause,
    });
  }

  const parsed = sessionGrantSchema.safeParse(payload);
  if (!parsed.success) {
    // Our own route handler, so this is a bug in this repository rather than a
    // backend that moved — but it is still a contract failure at the same seam,
    // and reporting it as anything else would send someone reading the backend.
    throw new AppError("contract", "The session service returned an unexpected shape.", {
      status,
      code: "contract_mismatch",
      cause: parsed.error,
    });
  }

  return parsed.data;
}

async function send(path: string, body: unknown): Promise<{ status: number; text: string }> {
  let response: Response;

  try {
    response = await fetch(path, {
      method: "POST",
      // The cookie is the credential. `same-origin` rather than `include`: these
      // routes are always same-origin, and the narrower value means a future
      // absolute URL cannot quietly start sending the session somewhere else.
      credentials: "same-origin",
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      // A bound on how long these can hang, which matters more here than for an
      // ordinary data call. `getFreshAccessToken` keeps one in-flight promise and
      // hands it to every waiter, so a refresh that never settles is not one slow
      // request — it is a session layer that never moves again: `booted` stays
      // false so the shell shows `loading` rather than the retry that exists for
      // an unreachable backend, and every later call awaits the same dead
      // promise. `fetch` has no default timeout, so without this only a manual
      // reload recovers, and it hangs the same way.
      signal: AbortSignal.timeout(SESSION_TIMEOUT_MS),
    });
  } catch (cause) {
    throw new AppError("network", "The app could not reach its session service.", {
      code: "network_error",
      cause,
    });
  }

  const text = await response.text();

  if (!response.ok) {
    throw normalizeError(toApiError(response, text));
  }

  return { status: response.status, text };
}

/**
 * The route handlers mirror the backend's `{detail, code}` envelope, so the
 * failure is dressed as an `ApiError` and handed to the one normaliser rather
 * than being classified a second time here — two places deciding what a 401
 * means is how the two eventually disagree.
 */
function toApiError(response: Response, text: string): ApiError {
  const retryAfterSeconds = parseRetryAfter(response.headers.get("retry-after"));

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new ApiError(
      response.status || NO_RESPONSE,
      "http_error",
      `The session request failed with status ${response.status}.`,
      { retryAfterSeconds },
    );
  }

  const envelope = body as { detail?: unknown; code?: unknown };
  const detail =
    typeof envelope.detail === "string"
      ? envelope.detail
      : `The session request failed with status ${response.status}.`;
  const code = typeof envelope.code === "string" ? envelope.code : "http_error";

  return new ApiError(response.status, code, detail, { body, retryAfterSeconds });
}
