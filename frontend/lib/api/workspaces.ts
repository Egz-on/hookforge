import type { WorkspaceCreateDto, WorkspaceMembershipDto } from "./dto";
import { apiRequest } from "./fetcher";
import { workspaceMembershipSchema } from "./schemas/me";

export function createWorkspace(body: WorkspaceCreateDto): Promise<WorkspaceMembershipDto> {
  return apiRequest("/api/v1/workspaces", {
    method: "POST",
    body,
    workspaceId: null,
    parse: (data) => workspaceMembershipSchema.parse(data),
  });
}
