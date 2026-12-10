from __future__ import annotations
from abc import ABC, abstractmethod
from domain.entities.workspace import Workspace
from uuid import UUID


class WorkspaceRepository(ABC):
    "Workspace repo"

    @abstractmethod
    async def save(self, workspace: Workspace) -> None: ...

    @abstractmethod
    async def get_by_id(self, workspace_id: UUID) -> Workspace | None: ...

    @abstractmethod
    async def get_for_update(self, workspace_id: UUID) -> Workspace | None:
        """Lock the workspace until the caller's transaction completes."""
        ...

    @abstractmethod
    async def get_by_owner(self, owner_id: UUID) -> Workspace | None: ...
