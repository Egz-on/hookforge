from __future__ import annotations
from abc import ABC, abstractmethod
from uuid import UUID

from domain.entities.workspace_member import WorkspaceMember


class WorkspaceMemberRepository(ABC):
    """Membership of users in workspaces (M:N with a role).

    Keyed on the composite `(workspace_id, user_id)` — `save` is an upsert on that
    pair, so re-saving a member changes only their role. `get` is the membership
    verification the auth path runs on every request (the Phase-6 trust boundary).
    """

    @abstractmethod
    async def save(self, member: WorkspaceMember) -> None: ...

    @abstractmethod
    async def get(
        self, workspace_id: UUID, user_id: UUID
    ) -> WorkspaceMember | None: ...

    @abstractmethod
    async def list_by_workspace(self, workspace_id: UUID) -> list[WorkspaceMember]: ...

    @abstractmethod
    async def list_for_user(self, user_id: UUID) -> list[WorkspaceMember]: ...

    # Backs active-workspace resolution: a user who belongs to exactly one workspace
    # sends no X-Workspace-Id header and their single membership is used (back-compat).

    @abstractmethod
    async def delete(self, workspace_id: UUID, user_id: UUID) -> None: ...
