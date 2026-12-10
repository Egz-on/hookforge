from __future__ import annotations
from abc import ABC, abstractmethod
from uuid import UUID

from domain.entities.invitation import Invitation


class InvitationRepository(ABC):
    """Email invitations to join a workspace.

    `get_by_token_hash` is the accept-flow lookup: the raw token is re-hashed and
    matched against the `token_hash` unique key. Revocation is a plain `delete` of
    the row (the audit log carries the durable record) — there is no status flag.
    """

    @abstractmethod
    async def save(self, invitation: Invitation) -> None: ...

    @abstractmethod
    async def get_by_id(self, invitation_id: UUID) -> Invitation | None: ...

    @abstractmethod
    async def get_by_token_hash(self, token_hash: str) -> Invitation | None:
        """Lock the matching invitation until the caller transaction completes."""
        ...

    @abstractmethod
    async def list_by_workspace(self, workspace_id: UUID) -> list[Invitation]: ...

    @abstractmethod
    async def delete(self, invitation_id: UUID) -> None: ...
