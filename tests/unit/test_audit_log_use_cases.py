"""Unit tests for AuditLogUseCases (fake append-only repo)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from domain.entities.audit_log import AuditLog


def _log(workspace_id, action="x.done", resource_type="x", **kw) -> AuditLog:
    return AuditLog(
        workspace_id=workspace_id,
        actor_user_id=kw.pop("actor_user_id", uuid4()),
        action=action,
        resource_type=resource_type,
        **kw,
    )


class TestList:
    async def test_scoped_to_workspace_and_newest_first(
        self, audit_log_use_cases, audit_log_repo
    ) -> None:
        ws_a, ws_b = uuid4(), uuid4()
        now = datetime.now(UTC)
        older = _log(ws_a, action="a.older")
        older.created_at = now - timedelta(hours=2)
        newer = _log(ws_a, action="a.newer")
        newer.created_at = now
        await audit_log_repo.save(older)
        await audit_log_repo.save(newer)
        await audit_log_repo.save(_log(ws_b, action="b.action"))

        views = await audit_log_use_cases.list(ws_a)

        assert [v.action for v in views] == [
            "a.newer",
            "a.older",
        ]  # scoped + newest-first

    async def test_filters_by_action_and_resource_type(
        self, audit_log_use_cases, audit_log_repo
    ) -> None:
        ws = uuid4()
        await audit_log_repo.save(
            _log(ws, action="member.removed", resource_type="workspace_member")
        )
        await audit_log_repo.save(
            _log(ws, action="invitation.created", resource_type="invitation")
        )

        by_action = await audit_log_use_cases.list(ws, action="member.removed")
        assert [v.action for v in by_action] == ["member.removed"]

        by_resource = await audit_log_use_cases.list(ws, resource_type="invitation")
        assert [v.resource_type for v in by_resource] == ["invitation"]

    async def test_pagination_over_newest_first(
        self, audit_log_use_cases, audit_log_repo
    ) -> None:
        ws = uuid4()
        base = datetime.now(UTC)
        for i in range(5):
            log = _log(ws, action=f"a.{i}")
            log.created_at = base - timedelta(minutes=i)  # a.0 newest ... a.4 oldest
            await audit_log_repo.save(log)

        page1 = await audit_log_use_cases.list(ws, limit=2, offset=0)
        page2 = await audit_log_use_cases.list(ws, limit=2, offset=2)

        assert [v.action for v in page1] == ["a.0", "a.1"]
        assert [v.action for v in page2] == ["a.2", "a.3"]

    async def test_filters_by_since_and_until(
        self, audit_log_use_cases, audit_log_repo
    ) -> None:
        ws = uuid4()
        base = datetime.now(UTC)
        old = _log(ws, action="a.old")
        old.created_at = base - timedelta(hours=5)
        mid = _log(ws, action="a.mid")
        mid.created_at = base - timedelta(hours=2)
        new = _log(ws, action="a.new")
        new.created_at = base
        for log in (old, mid, new):
            await audit_log_repo.save(log)

        since_only = await audit_log_use_cases.list(ws, since=base - timedelta(hours=3))
        assert {v.action for v in since_only} == {
            "a.mid",
            "a.new",
        }  # since is inclusive

        until_only = await audit_log_use_cases.list(ws, until=base - timedelta(hours=1))
        assert {v.action for v in until_only} == {
            "a.old",
            "a.mid",
        }  # until is exclusive

    async def test_maps_every_field_to_the_view(
        self, audit_log_use_cases, audit_log_repo
    ) -> None:
        ws, actor, resource = uuid4(), uuid4(), uuid4()
        log = AuditLog(
            workspace_id=ws,
            actor_user_id=actor,
            action="endpoint.deleted",
            resource_type="endpoint",
            resource_id=resource,
            metadata={"url": "https://example.com/hook"},
            ip_address="203.0.113.1",
        )
        await audit_log_repo.save(log)

        [view] = await audit_log_use_cases.list(ws)

        # Every one of the 9 fields is pinned so a swapped/dropped mapping is caught.
        assert view.id == log.id
        assert view.workspace_id == ws
        assert view.actor_user_id == actor
        assert view.action == "endpoint.deleted"
        assert view.resource_type == "endpoint"
        assert view.resource_id == resource
        assert view.metadata == {"url": "https://example.com/hook"}
        assert view.ip_address == "203.0.113.1"
        assert view.created_at == log.created_at
