"""Unit tests for the EndpointUseCases CRUD (fake repo — no DB)."""

from __future__ import annotations

from uuid import uuid4

import pytest

from application.dtos.endpoint_dtos import EndpointInput
from domain.exceptions.domain_exceptions import (
    EndpointNotFoundError,
    InvalidEndpointURLError,
    InvalidEventTypeError,
)

WORKSPACE_ID = uuid4()
URL = "https://receiver.example.com/hooks"


def _input(**kw: object) -> EndpointInput:
    defaults: dict = {
        "workspace_id": WORKSPACE_ID,
        "url": URL,
        "event_types": ["order.created"],
        "secret": None,
    }
    defaults.update(kw)
    return EndpointInput(**defaults)


class TestRegister:
    async def test_workspace_endpoint_quota_does_not_affect_other_workspaces(
        self, endpoint_use_cases
    ):
        from domain.common.constants import WorkspaceLimits
        from domain.exceptions.domain_exceptions import WorkspaceQuotaExceededError

        for _ in range(WorkspaceLimits.ENDPOINTS):
            await endpoint_use_cases.register(_input())
        with pytest.raises(WorkspaceQuotaExceededError):
            await endpoint_use_cases.register(_input())
        other = await endpoint_use_cases.register(_input(workspace_id=uuid4()))
        assert other.id is not None

    async def test_registers_and_returns_secret_once(
        self, endpoint_use_cases, endpoint_repo
    ) -> None:
        out = await endpoint_use_cases.register(_input())

        assert out.secret is not None
        assert out.secret.startswith("whsec_")
        assert out.url == URL
        assert out.event_types == ["order.created"]
        assert out.is_active is True
        assert endpoint_repo.saved[out.id].secret == out.secret

        # Reads never carry the secret again.
        fetched = await endpoint_use_cases.get(out.id, WORKSPACE_ID)
        assert fetched.secret is None

    async def test_keeps_caller_provided_secret(self, endpoint_use_cases) -> None:
        out = await endpoint_use_cases.register(_input(secret="whsec_mine"))
        assert out.secret == "whsec_mine"

    async def test_generated_secrets_are_unique(self, endpoint_use_cases) -> None:
        a = await endpoint_use_cases.register(_input())
        b = await endpoint_use_cases.register(_input())
        assert a.secret != b.secret

    async def test_invalid_url_raises(self, endpoint_use_cases) -> None:
        with pytest.raises(InvalidEndpointURLError):
            await endpoint_use_cases.register(_input(url="ftp://nope"))

    async def test_invalid_event_type_raises(self, endpoint_use_cases) -> None:
        with pytest.raises(InvalidEventTypeError):
            await endpoint_use_cases.register(_input(event_types=["nodot"]))

    async def test_empty_event_types_raises(self, endpoint_use_cases) -> None:
        # An endpoint subscribed to nothing is dead weight — reject at the edge.
        with pytest.raises(InvalidEventTypeError):
            await endpoint_use_cases.register(_input(event_types=[]))

    async def test_duplicate_event_types_are_deduplicated(
        self, endpoint_use_cases
    ) -> None:
        # The endpoint_subscriptions UK (endpoint_id, event_type) would reject
        # duplicates at persistence time — collapse them here, order-preserving.
        out = await endpoint_use_cases.register(
            _input(event_types=["order.created", "order.created", "invoice.paid"])
        )
        assert out.event_types == ["order.created", "invoice.paid"]


class TestGetAndList:
    async def test_get_scopes_by_workspace(self, endpoint_use_cases) -> None:
        out = await endpoint_use_cases.register(_input())
        with pytest.raises(EndpointNotFoundError):
            await endpoint_use_cases.get(out.id, uuid4())  # someone else's workspace

    async def test_get_missing_raises(self, endpoint_use_cases) -> None:
        with pytest.raises(EndpointNotFoundError):
            await endpoint_use_cases.get(uuid4(), WORKSPACE_ID)

    async def test_list_returns_only_workspace_endpoints_without_secrets(
        self, endpoint_use_cases
    ) -> None:
        mine = await endpoint_use_cases.register(_input())
        await endpoint_use_cases.register(_input(workspace_id=uuid4()))

        listed = await endpoint_use_cases.list(WORKSPACE_ID)

        assert [e.id for e in listed] == [mine.id]
        assert listed[0].secret is None


class TestUpdate:
    async def test_updates_url_and_event_types(self, endpoint_use_cases) -> None:
        out = await endpoint_use_cases.register(_input())

        updated = await endpoint_use_cases.update(
            out.id,
            WORKSPACE_ID,
            url="https://other.example.com/hooks",
            event_types=["invoice.paid", "order.created"],
        )

        assert updated.url == "https://other.example.com/hooks"
        assert updated.event_types == ["invoice.paid", "order.created"]

    async def test_deactivate_and_reactivate(
        self, endpoint_use_cases, endpoint_repo
    ) -> None:
        out = await endpoint_use_cases.register(_input())

        deactivated = await endpoint_use_cases.update(
            out.id, WORKSPACE_ID, is_active=False
        )
        assert deactivated.is_active is False

        endpoint_repo.saved[out.id].failure_count = 3
        reactivated = await endpoint_use_cases.update(
            out.id, WORKSPACE_ID, is_active=True
        )
        assert reactivated.is_active is True
        assert reactivated.failure_count == 0  # activate() resets the counter

    async def test_partial_update_keeps_other_fields(self, endpoint_use_cases) -> None:
        out = await endpoint_use_cases.register(_input())
        updated = await endpoint_use_cases.update(
            out.id, WORKSPACE_ID, url="https://other.example.com/hooks"
        )
        assert updated.event_types == ["order.created"]
        assert updated.is_active is True

    async def test_invalid_new_url_raises(self, endpoint_use_cases) -> None:
        out = await endpoint_use_cases.register(_input())
        with pytest.raises(InvalidEndpointURLError):
            await endpoint_use_cases.update(out.id, WORKSPACE_ID, url="nope")

    async def test_invalid_new_event_types_raise(self, endpoint_use_cases) -> None:
        out = await endpoint_use_cases.register(_input())
        with pytest.raises(InvalidEventTypeError):
            await endpoint_use_cases.update(out.id, WORKSPACE_ID, event_types=["nodot"])
        with pytest.raises(InvalidEventTypeError):
            await endpoint_use_cases.update(out.id, WORKSPACE_ID, event_types=[])

    async def test_update_scopes_by_workspace(self, endpoint_use_cases) -> None:
        out = await endpoint_use_cases.register(_input())
        with pytest.raises(EndpointNotFoundError):
            await endpoint_use_cases.update(out.id, uuid4(), is_active=False)


class TestDelete:
    async def test_deletes_owned_endpoint(
        self, endpoint_use_cases, endpoint_repo
    ) -> None:
        out = await endpoint_use_cases.register(_input())
        await endpoint_use_cases.delete(out.id, WORKSPACE_ID)
        assert endpoint_repo.saved == {}

    async def test_delete_scopes_by_workspace(
        self, endpoint_use_cases, endpoint_repo
    ) -> None:
        out = await endpoint_use_cases.register(_input())
        with pytest.raises(EndpointNotFoundError):
            await endpoint_use_cases.delete(out.id, uuid4())
        assert out.id in endpoint_repo.saved  # still there
