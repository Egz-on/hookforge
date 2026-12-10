"""Endpoints router — register/list/get/update/delete (workspace-scoped, protected).

Handlers are thin: parse schema -> call the use case -> build the response. Domain
errors (InvalidEventType/InvalidEndpointURL -> 422, EndpointNotFound -> 404,
EndpointInUse -> 409) are translated by the central exception handlers.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, status

from application.dtos.auth_dtos import AuthContext
from application.dtos.endpoint_dtos import EndpointInput, EndpointOutput
from application.use_cases.endpoint_use_cases import EndpointUseCases
from domain.entities.workspace_member import Role
from presentation.api.v1.schemas.endpoint_schemas import (
    EndpointCreate,
    EndpointCreatedResponse,
    EndpointResponse,
    EndpointUpdate,
)
from presentation.dependencies.auth import get_current_workspace
from presentation.dependencies.providers import get_endpoint_use_cases
from presentation.dependencies.rbac import require_role

router = APIRouter(prefix="/endpoints", tags=["endpoints"])

# Managing endpoints is an admin+ action for human callers (viewers/members are
# read-only); API keys keep their existing data-plane capability (faza6 §Roles / §F).
_require_manage = require_role(Role.ADMIN)


def _response(output: EndpointOutput) -> EndpointResponse:
    # The read model has no `secret` field, so reads can never carry it — even if
    # a use case mistakenly populated EndpointOutput.secret.
    return EndpointResponse(
        id=output.id,
        url=output.url,
        event_types=output.event_types,
        is_active=output.is_active,
        failure_count=output.failure_count,
        created_at=output.created_at,
    )


@router.post(
    "", status_code=status.HTTP_201_CREATED, response_model=EndpointCreatedResponse
)
async def register_endpoint(
    body: EndpointCreate,
    context: AuthContext = Depends(_require_manage),
    endpoints: EndpointUseCases = Depends(get_endpoint_use_cases),
) -> EndpointCreatedResponse:
    output = await endpoints.register(
        EndpointInput(
            workspace_id=context.workspace_id,
            url=body.url,
            event_types=body.event_types,
            secret=body.secret,
        )
    )
    assert output.secret is not None  # register always sets it
    return EndpointCreatedResponse(
        id=output.id,
        url=output.url,
        event_types=output.event_types,
        is_active=output.is_active,
        failure_count=output.failure_count,
        created_at=output.created_at,
        secret=output.secret,  # shown exactly once, only here
    )


@router.get("", response_model=list[EndpointResponse])
async def list_endpoints(
    context: AuthContext = Depends(get_current_workspace),
    endpoints: EndpointUseCases = Depends(get_endpoint_use_cases),
) -> list[EndpointResponse]:
    outputs = await endpoints.list(context.workspace_id)
    return [_response(o) for o in outputs]


@router.get("/{endpoint_id}", response_model=EndpointResponse)
async def get_endpoint(
    endpoint_id: UUID,
    context: AuthContext = Depends(get_current_workspace),
    endpoints: EndpointUseCases = Depends(get_endpoint_use_cases),
) -> EndpointResponse:
    output = await endpoints.get(endpoint_id, context.workspace_id)
    return _response(output)


@router.patch("/{endpoint_id}", response_model=EndpointResponse)
async def update_endpoint(
    endpoint_id: UUID,
    body: EndpointUpdate,
    context: AuthContext = Depends(_require_manage),
    endpoints: EndpointUseCases = Depends(get_endpoint_use_cases),
) -> EndpointResponse:
    output = await endpoints.update(
        endpoint_id,
        context.workspace_id,
        url=body.url,
        event_types=body.event_types,
        is_active=body.is_active,
    )
    return _response(output)


@router.delete("/{endpoint_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_endpoint(
    endpoint_id: UUID,
    context: AuthContext = Depends(_require_manage),
    endpoints: EndpointUseCases = Depends(get_endpoint_use_cases),
) -> None:
    await endpoints.delete(endpoint_id, context.workspace_id)
