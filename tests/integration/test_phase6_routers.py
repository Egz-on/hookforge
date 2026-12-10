"""End-to-end HTTP integration tests for the Phase 6 routers (members/invitations/audit).

Real app + DB + Redis. The invitation email is captured by a fake EmailSender (no SMTP
in tests); the raw token — which the API never returns — is parsed out of the captured
email body, exactly as a real invitee would click the emailed link.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Generator
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient

from application.exceptions import EmailDeliveryError
from application.ports.email_sender import EmailSender
from infrastructure.config.settings import get_settings
from presentation.api.main import app
from presentation.dependencies.providers import get_email_sender

pytestmark = pytest.mark.integration

_PW = "supersecret123"


def _email() -> str:
    return f"p6r-{uuid.uuid4().hex[:12]}@example.com"


class _RecordingEmailSender(EmailSender):
    def __init__(self) -> None:
        self.sent: list[tuple[str, str, str]] = []  # (to, subject, body)

    async def send(self, to: str, subject: str, body: str) -> None:
        self.sent.append((to, subject, body))


@pytest.fixture
def fake_email() -> Generator[_RecordingEmailSender]:
    sender = _RecordingEmailSender()
    app.dependency_overrides[get_email_sender] = lambda: sender
    yield sender
    app.dependency_overrides.pop(get_email_sender, None)


def _token_from_last_email(fake: _RecordingEmailSender) -> str:
    _to, _subject, body = fake.sent[-1]
    base_url = re.escape(get_settings().app.public_base_url.rstrip("/"))
    # The frontend serves /invite/[token]. Require the complete configured URL,
    # rather than accepting a token anywhere in the email or an obsolete query URL.
    matches = re.findall(
        rf"^{base_url}/invite/(hf_inv_[A-Za-z0-9_-]+)$", body, re.MULTILINE
    )
    assert len(matches) == 1, body
    return matches[0]


async def _register(client: AsyncClient, name: str) -> tuple[str, dict]:
    email = _email()
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": _PW, "workspace_name": name},
    )
    assert r.status_code == 201, r.text
    reg = r.json()
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": _PW})
    assert r.status_code == 200, r.text
    return r.json()["access_token"], reg


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


async def _login(client: AsyncClient, email: str) -> str:
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": _PW})
    assert r.status_code == 200, r.text
    return r.json()["access_token"]


async def _add_member(
    client: AsyncClient,
    admin: str,
    ws: str,
    role: str,
    fake_email: "_RecordingEmailSender",
) -> tuple[str, str]:
    """Invite + accept a fresh user with `role`, return (email, access_token)."""
    invitee = _email()
    await _invite(client, admin, ws, invitee, role)
    token = _token_from_last_email(fake_email)
    accepted = await client.post(
        "/api/v1/invitations/accept", json={"token": token, "password": _PW}
    )
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["workspace_id"] == ws
    assert accepted.json()["role"] == role
    return invitee, await _login(client, invitee)


async def _invite(
    client: AsyncClient, admin_token: str, workspace_id: str, email: str, role: str
) -> dict:
    r = await client.post(
        f"/api/v1/workspaces/{workspace_id}/invitations",
        json={"email": email, "role": role},
        headers=_auth(admin_token),
    )
    assert r.status_code == 201, r.text
    return r.json()


class TestInvitationFlow:
    @pytest.mark.parametrize("offset_us,expected", [(-1, 200), (0, 410), (1, 410)])
    async def test_created_invitation_expires_at_natural_clock_boundary(
        self, client, fake_email, set_login_rate_limit, monkeypatch, offset_us, expected
    ) -> None:
        """Advance only the application clock; never rewrite the stored expiry."""
        import application.use_cases.invitation_use_cases as invitation_module

        set_login_rate_limit(1000)
        admin, registration = await _register(client, "Expiry boundary")
        created_at = datetime.now(UTC)

        class Clock(datetime):
            current = created_at

            @classmethod
            def now(cls, tz=None):
                return (
                    cls.current.astimezone(tz)
                    if tz
                    else cls.current.replace(tzinfo=None)
                )

        monkeypatch.setattr(invitation_module, "datetime", Clock)
        invitation = await _invite(
            client, admin, registration["workspace_id"], _email(), "member"
        )
        expiry = datetime.fromisoformat(invitation["expires_at"].replace("Z", "+00:00"))
        assert expiry == created_at + timedelta(hours=72)
        Clock.current = expiry + timedelta(microseconds=offset_us)
        response = await client.post(
            "/api/v1/invitations/accept",
            json={"token": _token_from_last_email(fake_email), "password": _PW},
        )
        assert response.status_code == expected, response.text
        members = await client.get(
            f"/api/v1/workspaces/{registration['workspace_id']}/members",
            headers=_auth(admin),
        )
        assert len(members.json()) == (2 if expected == 200 else 1)

    async def test_create_emails_the_link_and_omits_the_raw_token(
        self, client: AsyncClient, fake_email, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        invitee = _email()

        body = await _invite(client, admin, reg["workspace_id"], invitee, "member")

        # The response carries the reference, NEVER the raw token or a link.
        assert body["invitation_id"] and body["email"] == invitee
        assert (
            "token" not in body and "raw_token" not in body and "accept_url" not in body
        )
        # The token reached the invitee by email only.
        assert len(fake_email.sent) == 1 and fake_email.sent[0][0] == invitee
        assert _token_from_last_email(fake_email).startswith("hf_inv_")

    @pytest.mark.security
    async def test_invite_then_accept_creates_member_and_consumes_token(
        self, client: AsyncClient, fake_email, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        ws = reg["workspace_id"]
        invitee = _email()
        await _invite(client, admin, ws, invitee, "member")
        token = _token_from_last_email(fake_email)

        r = await client.post(
            "/api/v1/invitations/accept", json={"token": token, "password": _PW}
        )
        assert r.status_code == 200, r.text
        acc = r.json()
        assert acc["workspace_id"] == ws and acc["role"] == "member"

        # The workspace now has two members; the listing never exposes token_hash.
        r = await client.get(f"/api/v1/workspaces/{ws}/members", headers=_auth(admin))
        assert r.status_code == 200
        members = r.json()
        assert len(members) == 2
        assert {m["role"] for m in members} == {"owner", "member"}

        # The capability is single-use, even while the member still exists.
        replay = await client.post(
            "/api/v1/invitations/accept", json={"token": token, "password": _PW}
        )
        assert replay.status_code == 404, replay.text
        assert replay.json()["code"] == "InvitationNotFoundError"

        removed = await client.delete(
            f"/api/v1/workspaces/{ws}/members/{acc['user_id']}", headers=_auth(admin)
        )
        assert removed.status_code == 204, removed.text
        # A removed member cannot resurrect access with the original emailed link.
        replay = await client.post(
            "/api/v1/invitations/accept", json={"token": token, "password": _PW}
        )
        assert replay.status_code == 404, replay.text
        assert replay.json()["code"] == "InvitationNotFoundError"
        remaining = await client.get(
            f"/api/v1/workspaces/{ws}/members", headers=_auth(admin)
        )
        assert remaining.status_code == 200, remaining.text
        assert [member["user_id"] for member in remaining.json()] == [reg["user_id"]]
        audit = await client.get(
            f"/api/v1/workspaces/{ws}/audit-logs?action=invitation.accepted",
            headers=_auth(admin),
        )
        assert audit.status_code == 200, audit.text
        assert len(audit.json()) == 1

    @pytest.mark.security
    @pytest.mark.parametrize("presented_password", [None, "incorrect-password"])
    async def test_existing_account_requires_current_password_before_membership(
        self, client: AsyncClient, fake_email, set_login_rate_limit, presented_password
    ) -> None:
        set_login_rate_limit(1000)
        admin, target = await _register(client, "Target workspace")
        account_token, existing = await _register(client, "Existing account workspace")
        identity = await client.get("/api/v1/auth/me", headers=_auth(account_token))
        assert identity.status_code == 200, identity.text
        invitee = identity.json()["email"]
        ws = target["workspace_id"]
        invitation = await _invite(client, admin, ws, invitee, "member")
        token = _token_from_last_email(fake_email)

        payload = {"token": token}
        if presented_password is not None:
            payload["password"] = presented_password
        refused = await client.post("/api/v1/invitations/accept", json=payload)
        assert refused.status_code == 401, refused.text
        assert refused.json()["code"] == "InvalidCredentialsError"
        members = await client.get(
            f"/api/v1/workspaces/{ws}/members", headers=_auth(admin)
        )
        assert members.status_code == 200, members.text
        assert [member["user_id"] for member in members.json()] == [target["user_id"]]
        pending = await client.get(
            f"/api/v1/workspaces/{ws}/invitations", headers=_auth(admin)
        )
        assert pending.status_code == 200, pending.text
        assert [item["id"] for item in pending.json()] == [invitation["invitation_id"]]

        # Failed account proof does not consume the capability; the current
        # password can attach the original user without replacing its credentials.
        accepted = await client.post(
            "/api/v1/invitations/accept", json={"token": token, "password": _PW}
        )
        assert accepted.status_code == 200, accepted.text
        assert accepted.json() == {
            "workspace_id": ws,
            "user_id": existing["user_id"],
            "role": "member",
        }
        assert await _login(client, invitee)
        replay = await client.post(
            "/api/v1/invitations/accept", json={"token": token, "password": _PW}
        )
        assert replay.status_code == 404, replay.text
        assert replay.json()["code"] == "InvitationNotFoundError"

    async def test_invitation_listing_hides_token_hash(
        self, client: AsyncClient, fake_email, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        await _invite(client, admin, reg["workspace_id"], _email(), "member")
        r = await client.get(
            f"/api/v1/workspaces/{reg['workspace_id']}/invitations",
            headers=_auth(admin),
        )
        assert r.status_code == 200
        [inv] = r.json()
        assert "token_hash" not in inv and "token" not in inv


class _UnavailableEmailSender(EmailSender):
    """Stands in for any transport (SMTP or Brevo) that cannot deliver."""

    async def send(self, to: str, subject: str, body: str) -> None:
        raise EmailDeliveryError()


@pytest.fixture
def unavailable_email() -> Generator[None]:
    app.dependency_overrides[get_email_sender] = _UnavailableEmailSender
    yield
    app.dependency_overrides.pop(get_email_sender, None)


class TestInvitationWhenEmailIsUnavailable:
    async def test_answers_503_and_stores_no_invitation(
        self, client: AsyncClient, unavailable_email, set_login_rate_limit
    ) -> None:
        # add-brevo-api-email-transport, scenario "Invitation when Brevo is
        # unavailable" (rollback half): the request transaction rolls back, so no
        # invitation exists without its email.
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        invitee = _email()
        r = await client.post(
            f"/api/v1/workspaces/{reg['workspace_id']}/invitations",
            json={"email": invitee, "role": "member"},
            headers=_auth(admin),
        )
        assert r.status_code == 503, r.text
        assert set(r.json()) == {"detail", "code"}
        assert r.json()["code"] == "EmailDeliveryError"
        assert invitee not in r.text

        listed = await client.get(
            f"/api/v1/workspaces/{reg['workspace_id']}/invitations",
            headers=_auth(admin),
        )
        assert listed.status_code == 200
        assert listed.json() == []


class TestRoleGates:
    async def test_member_and_viewer_cannot_manage_members(
        self, client: AsyncClient, fake_email, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        ws = reg["workspace_id"]

        for role in ("member", "viewer"):
            invitee = _email()
            await _invite(client, admin, ws, invitee, role)
            token = _token_from_last_email(fake_email)
            await client.post(
                "/api/v1/invitations/accept", json={"token": token, "password": _PW}
            )
            member_token = await _login(client, invitee)
            # Neither role may reach the member-management surface.
            r = await client.get(
                f"/api/v1/workspaces/{ws}/members", headers=_auth(member_token)
            )
            assert r.status_code == 403, (role, r.text)
            assert r.json()["code"] == "InsufficientRoleError"

    async def test_api_key_is_rejected_on_management_routes(
        self, client: AsyncClient, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        r = await client.post(
            "/api/v1/api-keys", json={"name": "ci"}, headers=_auth(admin)
        )
        raw_key = r.json()["raw_key"]

        r = await client.get(
            f"/api/v1/workspaces/{reg['workspace_id']}/members",
            headers={"Authorization": f"ApiKey {raw_key}"},
        )
        assert r.status_code == 403, r.text
        assert r.json()["code"] == "InsufficientRoleError"


class TestOwnerProtection:
    async def test_owner_cannot_be_demoted_or_removed(
        self, client: AsyncClient, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        ws, owner_id = reg["workspace_id"], reg["user_id"]

        r = await client.patch(
            f"/api/v1/workspaces/{ws}/members/{owner_id}",
            json={"role": "member"},
            headers=_auth(admin),
        )
        assert r.status_code == 409, r.text
        assert r.json()["code"] == "CannotRemoveOwnerError"

        r = await client.delete(
            f"/api/v1/workspaces/{ws}/members/{owner_id}", headers=_auth(admin)
        )
        assert r.status_code == 409, r.text

    async def test_cannot_invite_as_owner(
        self, client: AsyncClient, fake_email, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        r = await client.post(
            f"/api/v1/workspaces/{reg['workspace_id']}/invitations",
            json={"email": _email(), "role": "owner"},
            headers=_auth(admin),
        )
        assert r.status_code == 409, r.text


class TestCrossTenant:
    async def test_managing_a_foreign_workspace_is_404(
        self, client: AsyncClient, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin_a, _ = await _register(client, "A")
        _, reg_b = await _register(client, "B")

        r = await client.get(
            f"/api/v1/workspaces/{reg_b['workspace_id']}/members",
            headers=_auth(admin_a),  # A is not a member of B
        )
        assert r.status_code == 404, r.text
        assert r.json()["code"] == "NotAMemberError"


class TestChangeRoleAndAudit:
    async def test_change_role_promotes_then_admin_can_manage(
        self, client: AsyncClient, fake_email, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        ws = reg["workspace_id"]
        invitee = _email()
        await _invite(client, admin, ws, invitee, "member")
        token = _token_from_last_email(fake_email)
        acc = (
            await client.post(
                "/api/v1/invitations/accept", json={"token": token, "password": _PW}
            )
        ).json()
        bob_id = acc["user_id"]

        # Before promotion bob (member) is blocked.
        bob_token = await _login(client, invitee)
        assert (
            await client.get(
                f"/api/v1/workspaces/{ws}/members", headers=_auth(bob_token)
            )
        ).status_code == 403

        # Promote to admin.
        r = await client.patch(
            f"/api/v1/workspaces/{ws}/members/{bob_id}",
            json={"role": "admin"},
            headers=_auth(admin),
        )
        assert r.status_code == 200 and r.json()["role"] == "admin"

        # Now bob (admin) can manage.
        bob_token = await _login(client, invitee)
        assert (
            await client.get(
                f"/api/v1/workspaces/{ws}/members", headers=_auth(bob_token)
            )
        ).status_code == 200

        # ...and can be removed by the owner.
        assert (
            await client.delete(
                f"/api/v1/workspaces/{ws}/members/{bob_id}", headers=_auth(admin)
            )
        ).status_code == 204
        members = (
            await client.get(f"/api/v1/workspaces/{ws}/members", headers=_auth(admin))
        ).json()
        assert len(members) == 1

    async def test_audit_log_is_admin_only_and_records_actions(
        self, client: AsyncClient, fake_email, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        ws = reg["workspace_id"]
        invitee = _email()
        await _invite(client, admin, ws, invitee, "member")
        token = _token_from_last_email(fake_email)
        await client.post(
            "/api/v1/invitations/accept", json={"token": token, "password": _PW}
        )

        r = await client.get(
            f"/api/v1/workspaces/{ws}/audit-logs", headers=_auth(admin)
        )
        assert r.status_code == 200, r.text
        actions = {e["action"] for e in r.json()}
        assert {"invitation.created", "invitation.accepted"} <= actions
        # The audit read is scoped + admin-only; a filter works.
        created = (
            await client.get(
                f"/api/v1/workspaces/{ws}/audit-logs?action=invitation.created",
                headers=_auth(admin),
            )
        ).json()
        assert created and all(e["action"] == "invitation.created" for e in created)

        # A non-admin member cannot read the audit trail.
        member_token = await _login(client, invitee)
        assert (
            await client.get(
                f"/api/v1/workspaces/{ws}/audit-logs", headers=_auth(member_token)
            )
        ).status_code == 403


class TestExistingWriteGates:
    _EP = {"url": "https://x.example.com/hook", "event_types": ["order.created"]}
    _EVENT = {"event_type": "order.created", "payload": {}}

    async def test_viewer_is_read_only(
        self, client: AsyncClient, fake_email, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        _, viewer = await _add_member(
            client, admin, reg["workspace_id"], "viewer", fake_email
        )

        # A viewer can READ the data plane...
        assert (
            await client.get("/api/v1/endpoints", headers=_auth(viewer))
        ).status_code == 200
        # ...but cannot send events or manage endpoints (403).
        assert (
            await client.post(
                "/api/v1/events/send", json=self._EVENT, headers=_auth(viewer)
            )
        ).status_code == 403
        assert (
            await client.post("/api/v1/endpoints", json=self._EP, headers=_auth(viewer))
        ).status_code == 403

    async def test_member_can_send_but_not_manage(
        self, client: AsyncClient, fake_email, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        _, member = await _add_member(
            client, admin, reg["workspace_id"], "member", fake_email
        )

        # A member CAN send events...
        r = await client.post(
            "/api/v1/events/send", json=self._EVENT, headers=_auth(member)
        )
        assert r.status_code in (200, 202), r.text
        # ...but CANNOT manage endpoints (admin+).
        assert (
            await client.post("/api/v1/endpoints", json=self._EP, headers=_auth(member))
        ).status_code == 403

    async def test_api_key_and_alert_rule_management_require_admin(
        self, client: AsyncClient, fake_email, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        ws = reg["workspace_id"]
        _, viewer = await _add_member(client, admin, ws, "viewer", fake_email)
        _, member = await _add_member(client, admin, ws, "member", fake_email)
        rule = {
            "failure_threshold": 5,
            "window_minutes": 10,
            "channel": "email",
            "destination": "ops@example.com",
        }
        # Both below admin -> both managed writes are 403 (each router has its own gate).
        for token in (viewer, member):
            assert (
                await client.post(
                    "/api/v1/api-keys", json={"name": "k"}, headers=_auth(token)
                )
            ).status_code == 403
            assert (
                await client.post(
                    "/api/v1/alert-rules", json=rule, headers=_auth(token)
                )
            ).status_code == 403

    async def test_replay_rejects_api_keys_and_viewers(
        self, client: AsyncClient, fake_email, set_login_rate_limit
    ) -> None:
        set_login_rate_limit(1000)
        admin, reg = await _register(client, "Acme")
        # The replay gate (member+, JWT-only) runs before any delivery lookup, so a
        # random delivery id is enough to exercise the auth rejection.
        raw_key = (
            await client.post(
                "/api/v1/api-keys", json={"name": "ci"}, headers=_auth(admin)
            )
        ).json()["raw_key"]
        r = await client.post(
            f"/api/v1/deliveries/{uuid.uuid4()}/replay",
            headers={"Authorization": f"ApiKey {raw_key}"},
        )
        assert r.status_code == 403, r.text  # API key rejected (jwt_only)

        _, viewer = await _add_member(
            client, admin, reg["workspace_id"], "viewer", fake_email
        )
        r = await client.post(
            f"/api/v1/deliveries/{uuid.uuid4()}/replay", headers=_auth(viewer)
        )
        assert r.status_code == 403, r.text  # viewer is below member
