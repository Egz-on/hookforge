from __future__ import annotations
from abc import ABC, abstractmethod
from uuid import UUID

from domain.entities.replay_job import ReplayJob


class ReplayJobRepository(ABC):
    @abstractmethod
    async def save(self, replay_job: ReplayJob) -> None: ...

    @abstractmethod
    async def get_by_id(self, replay_job_id: UUID) -> ReplayJob | None: ...

    @abstractmethod
    async def list_by_workspace(self, workspace_id: UUID) -> list[ReplayJob]: ...
