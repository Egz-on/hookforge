"""Endpoint CRUD use cases — register, list, get, update, delete.

One grouped use-case class for the endpoint resource (same shape as AuthUseCases).
Every operation is scoped by workspace_id: an endpoint that exists but belongs to
another workspace is reported as "not found" (anti-enumeration, like API keys).
"""

from __future__ import annotations

import secrets
from uuid import UUID

from application.dtos.endpoint_dtos import EndpointInput, EndpointOutput
from application.services.webhook_url_guard import WebhookUrlGuard
from domain.entities.endpoint import Endpoint, EndpointURL, EventType
from domain.common.constants import WorkspaceLimits
from domain.exceptions.domain_exceptions import (
    EndpointNotFoundError,
    InvalidEventTypeError,
    WorkspaceQuotaExceededError,
)
from domain.repositories.endpoint_repository import EndpointRepository
from domain.repositories.workspace_repository import WorkspaceRepository

# Svix-style shared secret handed to the receiver for signature verification.
_SECRET_PREFIX = "whsec_"
_SECRET_ENTROPY_BYTES = 32


def _generate_secret() -> str:
    return _SECRET_PREFIX + secrets.token_hex(_SECRET_ENTROPY_BYTES)


def _parse_event_types(values: list[str]) -> list[EventType]:
    """Validate and normalize a subscription list.

    Empty is rejected (an endpoint subscribed to nothing is dead weight) and
    duplicates are collapsed order-preservingly — the endpoint_subscriptions
    table has a UK on (endpoint_id, event_type), so passing duplicates through
    would blow up as an IntegrityError at persistence time.
    """
    if not values:
        raise InvalidEventTypeError("<empty — at least one event type is required>")
    return [EventType(v) for v in dict.fromkeys(values)]


def _to_output(endpoint: Endpoint, *, include_secret: bool = False) -> EndpointOutput:
    return EndpointOutput(
        id=endpoint.id,
        workspace_id=endpoint.workspace_id,
        url=endpoint.url.value,
        event_types=[e.value for e in endpoint.event_types],
        is_active=endpoint.is_active,
        failure_count=endpoint.failure_count,
        created_at=endpoint.created_at,
        # The secret is shown exactly once — at registration. Reads never carry it.
        secret=endpoint.secret if include_secret else None,
    )


class EndpointUseCases:
    def __init__(
        self,
        endpoints: EndpointRepository,
        url_guard: WebhookUrlGuard,
        workspaces: WorkspaceRepository,
    ) -> None:
        self._endpoints = endpoints
        self._url_guard = url_guard
        self._workspaces = workspaces

    async def register(self, data: EndpointInput) -> EndpointOutput:
        url = EndpointURL(data.url)  # raises InvalidEndpointURLError (422)
        # SSRF defense: refuse a target that resolves to a non-public address before it is
        # ever stored (UnsafeWebhookURLError -> 422). Re-checked at delivery (rebinding).
        await self._url_guard.ensure_safe(url.value)
        event_types = _parse_event_types(
            data.event_types
        )  # InvalidEventTypeError (422)

        # Serialize the quota check with other creates in this workspace. DNS
        # validation above happens before the lock to avoid holding it on lookup.
        await self._workspaces.get_for_update(data.workspace_id)
        if (
            await self._endpoints.count_by_workspace(data.workspace_id)
            >= WorkspaceLimits.ENDPOINTS
        ):
            raise WorkspaceQuotaExceededError("endpoints", WorkspaceLimits.ENDPOINTS)

        endpoint = Endpoint(
            workspace_id=data.workspace_id,
            url=url,
            # `is not None` (not `or`): an explicitly provided secret is honored
            # verbatim — a falsy string must not be silently replaced.
            secret=data.secret if data.secret is not None else _generate_secret(),
            event_types=event_types,
        )
        await self._endpoints.save(endpoint)
        return _to_output(endpoint, include_secret=True)

    async def get(self, endpoint_id: UUID, workspace_id: UUID) -> EndpointOutput:
        endpoint = await self._get_owned(endpoint_id, workspace_id)
        return _to_output(endpoint)

    async def update(
        self,
        endpoint_id: UUID,
        workspace_id: UUID,
        *,
        url: str | None = None,
        event_types: list[str] | None = None,
        is_active: bool | None = None,
    ) -> EndpointOutput:
        endpoint = await self._get_owned(endpoint_id, workspace_id)

        if url is not None:
            new_url = EndpointURL(url)
            await self._url_guard.ensure_safe(new_url.value)  # SSRF re-check on change
            endpoint.url = new_url
        if event_types is not None:
            endpoint.event_types = _parse_event_types(event_types)
        if is_active is not None:
            # Go through the entity behaviors so activate() also resets failure_count.
            if is_active:
                endpoint.activate()
            else:
                endpoint.deactivate()

        await self._endpoints.save(endpoint)
        return _to_output(endpoint)

    async def delete(self, endpoint_id: UUID, workspace_id: UUID) -> None:
        endpoint = await self._get_owned(endpoint_id, workspace_id)
        await self._endpoints.delete(endpoint.id)

    # Defined last on purpose: `list` shadows the builtin inside the class body,
    # so any later `list[...]` annotation would resolve to this method (mypy error).
    async def list(self, workspace_id: UUID) -> list[EndpointOutput]:
        endpoints = await self._endpoints.get_by_workspace_id(workspace_id)
        return [_to_output(e) for e in endpoints]

    async def _get_owned(self, endpoint_id: UUID, workspace_id: UUID) -> Endpoint:
        """Load an endpoint and enforce workspace ownership.

        "Missing" and "belongs to someone else" raise the same error so a caller
        cannot probe which endpoint ids exist across workspaces.
        """
        endpoint = await self._endpoints.get_by_id(endpoint_id)
        if endpoint is None or endpoint.workspace_id != workspace_id:
            raise EndpointNotFoundError()
        return endpoint
