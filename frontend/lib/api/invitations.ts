import type {
  InvitationAcceptDto,
  InvitationAcceptedDto,
  InvitationCreateDto,
  InvitationCreatedDto,
  InvitationDto,
} from "./dto";
import { apiRequest, type RequestScope } from "./fetcher";
import {
  invitationAcceptSchema,
  invitationAcceptedResponseSchema,
  invitationCreateSchema,
  invitationCreatedResponseSchema,
  invitationResponseSchema,
} from "./schemas/invitations";
import { parseList } from "./schemas/parse";

/**
 * The invitations resource, as HTTP — three admin routes and one public one,
 * which is the widest trust gap any file in this directory spans.
 *
 * The admin routes scope by **path**, like members: `X-Workspace-Id` is
 * ignored, so `workspaceId` is an explicit parameter and the ambient header
 * merely rides along. The 201 from create carries *no token* — the invitee
 * receives it by email, the console holds only the reference — so there is
 * nothing here to reveal, cache, or forget to redact.
 *
 * There are no duplicate guards server-side: inviting the same address twice is
 * two rows, and inviting an existing member succeeds (their accept later
 * no-ops). A hook must not wait for a 409 that will never come.
 */

const WORKSPACES_PATH = "/api/v1/workspaces";

/**
 * The public accept route lives at the top level, not under a workspace — the
 * invitee does not know their workspace id yet; learning it is what accepting
 * is *for*.
 */
const ACCEPT_PATH = "/api/v1/invitations/accept";

/** Path-encoded, so an id from a route param cannot escape into the URL's shape. */
function invitationsPath(workspaceId: string): string {
  return `${WORKSPACES_PATH}/${encodeURIComponent(workspaceId)}/invitations`;
}

function invitationPath(workspaceId: string, invitationId: string): string {
  return `${invitationsPath(workspaceId)}/${encodeURIComponent(invitationId)}`;
}

/**
 * Pending rows only in spirit — the backend keeps expired rows listed until
 * someone revokes them (there is no status column to filter on), so "expired"
 * is computed client-side from `expires_at` and shown, not hidden.
 */
export function listInvitations(
  workspaceId: string,
  { signal }: RequestScope = {},
): Promise<InvitationDto[]> {
  return apiRequest(invitationsPath(workspaceId), {
    signal,
    parse: (data) => parseList(invitationResponseSchema, data),
  });
}

/**
 * 201 with the invitation *reference*, never the token. One residual hazard
 * worth knowing at the call site: the backend sends the invite email before its
 * transaction commits, so a 500 here may still have delivered a dead link — a
 * retry after a server error is therefore a second email, not a repair.
 */
export function createInvitation(
  workspaceId: string,
  body: InvitationCreateDto,
  { signal }: RequestScope = {},
): Promise<InvitationCreatedDto> {
  return apiRequest(invitationsPath(workspaceId), {
    method: "POST",
    body: invitationCreateSchema.parse(body),
    signal,
    parse: (data) => invitationCreatedResponseSchema.parse(data),
  });
}

/**
 * 204, so there is no body to parse and nothing to return. A hard delete — the
 * row is gone, and a later accept of its token answers 404, indistinguishable
 * from a token that never existed. That indistinguishability is the feature.
 */
export async function revokeInvitation(
  workspaceId: string,
  invitationId: string,
  { signal }: RequestScope = {},
): Promise<void> {
  await apiRequest<void>(invitationPath(workspaceId, invitationId), { method: "DELETE", signal });
}

/**
 * The one public POST in this app, and the options say so explicitly.
 *
 * `authenticated: false` because the token in the body IS the credential — the
 * route ignores any bearer, and the caller is typically a logged-out invitee
 * holding an email link. Left to the default, a cold tab would detour through
 * the refresh handshake before a request the backend never wanted authenticated,
 * and a dead session cookie would turn "accept this invite" into a refresh
 * failure. `workspaceId: null` for the same reason `/me` opts out: the invitee
 * has no workspace yet — the response is what tells them which one they joined —
 * and no `Authorization` or `X-Workspace-Id` header may leak onto a public
 * route.
 *
 * The token is never logged, never echoed, and appears nowhere but the body of
 * this one request. The 200 mints no session: the flow continues to login, then
 * selects the returned `workspace_id`.
 */
export function acceptInvitation(
  body: InvitationAcceptDto,
  { signal }: RequestScope = {},
): Promise<InvitationAcceptedDto> {
  return apiRequest(ACCEPT_PATH, {
    method: "POST",
    body: invitationAcceptSchema.parse(body),
    signal,
    authenticated: false,
    workspaceId: null,
    parse: (data) => invitationAcceptedResponseSchema.parse(data),
  });
}
