import type { MemberDto, RoleChangeDto } from "./dto";
import { apiRequest, type RequestScope } from "./fetcher";
import { memberResponseSchema, roleChangeSchema } from "./schemas/members";
import { parseList } from "./schemas/parse";

/**
 * The members resource, as HTTP.
 *
 * `workspaceId` is an explicit parameter here, unlike every data-plane resource,
 * and that is the contract's doing rather than a style choice: these routes
 * scope by the **path** (`/workspaces/{workspace_id}/members`) and ignore the
 * `X-Workspace-Id` header entirely. An ambient header cannot address them, so
 * the caller's hook passes the selected workspace in — the header still rides
 * along from the fetcher's default, harmlessly, because stripping it would mean
 * a special case for no gain.
 *
 * JWT-only server-side (`require_workspace_role(ADMIN)`): an API-key caller
 * gets a 403, a non-member gets a **404** whose detail is literally "Workspace
 * not found" — deliberate anti-enumeration, so it must never be rendered as
 * "member not found" — and a member below admin gets the 403 the capability
 * gate exists to spare them from meeting.
 */

const WORKSPACES_PATH = "/api/v1/workspaces";

/** Path-encoded, so an id from a route param cannot escape into the URL's shape. */
function membersPath(workspaceId: string): string {
  return `${WORKSPACES_PATH}/${encodeURIComponent(workspaceId)}/members`;
}

function memberPath(workspaceId: string, userId: string): string {
  return `${membersPath(workspaceId)}/${encodeURIComponent(userId)}`;
}

export function listMembers(
  workspaceId: string,
  { signal }: RequestScope = {},
): Promise<MemberDto[]> {
  return apiRequest(membersPath(workspaceId), {
    signal,
    parse: (data) => parseList(memberResponseSchema, data),
  });
}

/**
 * The one write with a 409 worth naming: any attempt to touch the owner — or to
 * hand `role: "owner"` to anyone — answers `CannotRemoveOwnerError`, because
 * the owner is single and untouchable and ownership transfer does not exist.
 * The role picker never offers it, so meeting the 409 means the UI and the
 * backend disagree about who the owner is, and the backend's sentence is the
 * one worth showing.
 */
export function changeMemberRole(
  workspaceId: string,
  userId: string,
  body: RoleChangeDto,
  { signal }: RequestScope = {},
): Promise<MemberDto> {
  return apiRequest(memberPath(workspaceId, userId), {
    method: "PATCH",
    body: roleChangeSchema.parse(body),
    signal,
    parse: (data) => memberResponseSchema.parse(data),
  });
}

/**
 * 204, so there is no body to parse and nothing to return. Removal cascades:
 * the backend also revokes the removed user's pending invitations to this
 * workspace, so an invitations list on the same screen should refetch. There is
 * no self-guard — an admin can remove themselves, and the caller owns deciding
 * whether that deserves a sharper confirm.
 */
export async function removeMember(
  workspaceId: string,
  userId: string,
  { signal }: RequestScope = {},
): Promise<void> {
  await apiRequest<void>(memberPath(workspaceId, userId), { method: "DELETE", signal });
}
