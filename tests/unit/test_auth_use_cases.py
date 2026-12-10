"""Unit tests for AuthUseCases orchestration (fake repos + ports)."""

from __future__ import annotations

import asyncio
from datetime import timedelta
from uuid import uuid4

import pytest

from application.dtos.auth_dtos import RegisterUserResult, TokenPair
from application.exceptions import InvalidTokenError, RevokedTokenError
from domain.entities.user import Email
from domain.entities.workspace import Workspace
from domain.entities.workspace_member import Role, WorkspaceMember
from domain.exceptions.domain_exceptions import (
    InvalidCredentialsError,
    InvalidEmailError,
    UserAlreadyExistsError,
    UserInactiveError,
    WeakPasswordError,
)

EMAIL = "alice@example.com"
PW = "supersecret123"


class TestRegister:
    async def test_creates_user_and_workspace(
        self, auth_use_cases, user_repo, workspace_repo
    ) -> None:
        result = await auth_use_cases.register(EMAIL, PW, "Acme")
        assert isinstance(result, RegisterUserResult)
        user = await user_repo.get_by_email(Email(EMAIL))
        assert user is not None and user.id == result.user_id
        workspace = await workspace_repo.get_by_owner(user.id)
        assert workspace is not None
        assert workspace.id == result.workspace_id
        assert workspace.name == "Acme"

    async def test_creates_owner_membership_for_the_creator(
        self, auth_use_cases, workspace_member_repo
    ) -> None:
        # The creator is the first member with the OWNER role — the row the
        # membership-verified auth path resolves for a single-workspace user.
        result = await auth_use_cases.register(EMAIL, PW, "Acme")
        member = await workspace_member_repo.get(result.workspace_id, result.user_id)
        assert member is not None
        assert member.role is Role.OWNER

    async def test_password_is_hashed_not_stored_plaintext(
        self, auth_use_cases, user_repo, password_hasher
    ) -> None:
        await auth_use_cases.register(EMAIL, PW, "Acme")
        user = await user_repo.get_by_email(Email(EMAIL))
        assert user is not None
        assert user.password_hash != PW
        assert user.password_hash == await password_hasher.hash(
            PW
        )  # ran through the hasher
        assert await password_hasher.verify(PW, user.password_hash) is True

    async def test_duplicate_email_raises(self, auth_use_cases) -> None:
        await auth_use_cases.register(EMAIL, PW, "Acme")
        with pytest.raises(UserAlreadyExistsError):
            await auth_use_cases.register(EMAIL, PW, "Other")

    async def test_invalid_email_raises(self, auth_use_cases) -> None:
        with pytest.raises(InvalidEmailError):
            await auth_use_cases.register("not-an-email", PW, "Acme")

    async def test_weak_password_raises(self, auth_use_cases) -> None:
        with pytest.raises(WeakPasswordError):
            await auth_use_cases.register(EMAIL, "short", "Acme")


class TestAuthenticate:
    async def test_returns_token_pair_and_records_login(
        self, auth_use_cases, user_repo
    ) -> None:
        await auth_use_cases.register(EMAIL, PW, "Acme")
        pair = await auth_use_cases.authenticate(EMAIL, PW)
        assert isinstance(pair, TokenPair)
        assert pair.access_token and pair.refresh_token
        assert pair.expires_in > 0
        user = await user_repo.get_by_email(Email(EMAIL))
        assert user is not None and user.last_login_at is not None

    async def test_unknown_email_raises_generic(self, auth_use_cases) -> None:
        with pytest.raises(InvalidCredentialsError):
            await auth_use_cases.authenticate("nobody@example.com", PW)

    async def test_wrong_password_raises_generic(self, auth_use_cases) -> None:
        await auth_use_cases.register(EMAIL, PW, "Acme")
        with pytest.raises(InvalidCredentialsError):
            await auth_use_cases.authenticate(EMAIL, "wrong-password")

    async def test_malformed_email_is_generic_not_invalid_email(
        self, auth_use_cases
    ) -> None:
        # Login must not reveal that the email was malformed (enumeration).
        with pytest.raises(InvalidCredentialsError):
            await auth_use_cases.authenticate("bad", PW)

    async def test_inactive_user_raises(self, auth_use_cases, user_repo) -> None:
        await auth_use_cases.register(EMAIL, PW, "Acme")
        user = await user_repo.get_by_email(Email(EMAIL))
        assert user is not None
        user.deactivate()
        await user_repo.save(user)
        with pytest.raises(UserInactiveError):
            await auth_use_cases.authenticate(EMAIL, PW)


class TestRefreshAndLogout:
    async def test_refresh_rotates_and_revokes_old(self, auth_use_cases) -> None:
        await auth_use_cases.register(EMAIL, PW, "Acme")
        pair = await auth_use_cases.authenticate(EMAIL, PW)
        new_pair = await auth_use_cases.refresh(pair.refresh_token)
        assert new_pair.refresh_token != pair.refresh_token
        with pytest.raises(RevokedTokenError):
            await auth_use_cases.refresh(pair.refresh_token)

    async def test_refresh_with_access_token_raises_invalid(
        self, auth_use_cases
    ) -> None:
        await auth_use_cases.register(EMAIL, PW, "Acme")
        pair = await auth_use_cases.authenticate(EMAIL, PW)
        with pytest.raises(InvalidTokenError):
            await auth_use_cases.refresh(pair.access_token)

    async def test_refresh_unknown_jti_raises_revoked(
        self, auth_use_cases, refresh_store
    ) -> None:
        await auth_use_cases.register(EMAIL, PW, "Acme")
        pair = await auth_use_cases.authenticate(EMAIL, PW)
        refresh_store.jtis.clear()  # jti vanished (already used / stolen)
        with pytest.raises(RevokedTokenError):
            await auth_use_cases.refresh(pair.refresh_token)

    async def test_refresh_refuses_a_deactivated_user(
        self, auth_use_cases, user_repo
    ) -> None:
        # Deactivation has to end the session, not just block the next password
        # login. Rotation mints a new pair from the refresh token alone, so without
        # an active check here a user deactivated mid-session renews indefinitely
        # and `deactivate()` revokes nothing.
        await auth_use_cases.register(EMAIL, PW, "Acme")
        pair = await auth_use_cases.authenticate(EMAIL, PW)

        user = await user_repo.get_by_email(Email(EMAIL))
        assert user is not None
        user.deactivate()
        await user_repo.save(user)

        with pytest.raises(UserInactiveError):
            await auth_use_cases.refresh(pair.refresh_token)

    async def test_refused_refresh_does_not_consume_the_token(
        self, auth_use_cases, user_repo
    ) -> None:
        # The active check runs before the rotation, so a deactivation that is
        # reversed does not also cost the user their session.
        await auth_use_cases.register(EMAIL, PW, "Acme")
        pair = await auth_use_cases.authenticate(EMAIL, PW)

        user = await user_repo.get_by_email(Email(EMAIL))
        assert user is not None
        user.deactivate()
        await user_repo.save(user)
        with pytest.raises(UserInactiveError):
            await auth_use_cases.refresh(pair.refresh_token)

        user.activate()
        await user_repo.save(user)
        assert await auth_use_cases.refresh(pair.refresh_token) is not None

    async def test_refresh_reuse_detection_revokes_all_sessions(
        self, auth_use_cases
    ) -> None:
        await auth_use_cases.register(EMAIL, PW, "Acme")
        pair1 = await auth_use_cases.authenticate(EMAIL, PW)
        pair2 = await auth_use_cases.refresh(pair1.refresh_token)  # rotate pair1 away
        # Replaying the already-rotated pair1 is reuse -> theft response.
        with pytest.raises(RevokedTokenError):
            await auth_use_cases.refresh(pair1.refresh_token)
        # every session for that user is now revoked, including the current one.
        with pytest.raises(RevokedTokenError):
            await auth_use_cases.refresh(pair2.refresh_token)

    async def test_logout_revokes_refresh_jti(
        self, auth_use_cases, refresh_store
    ) -> None:
        await auth_use_cases.register(EMAIL, PW, "Acme")
        pair = await auth_use_cases.authenticate(EMAIL, PW)
        assert len(refresh_store.jtis) == 1
        await auth_use_cases.logout(pair.refresh_token)
        assert len(refresh_store.jtis) == 0

    async def test_logout_with_access_token_raises_invalid(
        self, auth_use_cases
    ) -> None:
        await auth_use_cases.register(EMAIL, PW, "Acme")
        pair = await auth_use_cases.authenticate(EMAIL, PW)
        with pytest.raises(InvalidTokenError):
            await auth_use_cases.logout(pair.access_token)


class TestMe:
    """`me` is the only way a client learns its own email/workspaces — the access
    token carries neither."""

    async def test_returns_identity_and_the_single_workspace(
        self, auth_use_cases, user_repo
    ) -> None:
        reg = await auth_use_cases.register(EMAIL, PW, "Acme")
        await auth_use_cases.authenticate(EMAIL, PW)  # stamps last_login_at

        view = await auth_use_cases.me(reg.user_id)

        assert view.user_id == reg.user_id
        assert view.email == EMAIL  # the claim the JWT cannot carry
        assert view.is_active is True
        assert view.last_login_at is not None
        assert len(view.workspaces) == 1
        ws = view.workspaces[0]
        assert (ws.workspace_id, ws.name, ws.role) == (
            reg.workspace_id,
            "Acme",
            "owner",
        )

    async def test_no_memberships_returns_an_empty_tuple_not_an_error(
        self, auth_use_cases, workspace_member_repo
    ) -> None:
        # A user whose last membership was removed still has an identity to report;
        # /me must answer 200 with an empty list, never fail.
        reg = await auth_use_cases.register(EMAIL, PW, "Acme")
        await workspace_member_repo.delete(reg.workspace_id, reg.user_id)

        view = await auth_use_cases.me(reg.user_id)

        assert view.email == EMAIL
        assert view.workspaces == ()

    async def test_several_workspaces_are_ordered_by_joined_at(
        self, auth_use_cases, workspace_repo, workspace_member_repo
    ) -> None:
        reg = await auth_use_cases.register(EMAIL, PW, "Acme")
        acme = await workspace_repo.get_by_id(reg.workspace_id)
        assert acme is not None
        # Saved NEWEST-first so insertion order can't accidentally produce the
        # expected result: only the sort in `me` can.
        for name, days in (("Zeta", 3), ("Beta", 1)):
            other = Workspace(name=name, owner_id=uuid4())
            await workspace_repo.save(other)
            await workspace_member_repo.save(
                WorkspaceMember(
                    workspace_id=other.id,
                    user_id=reg.user_id,
                    role=Role.MEMBER,
                    created_at=acme.created_at + timedelta(days=days),
                )
            )

        view = await auth_use_cases.me(reg.user_id)

        assert [w.name for w in view.workspaces] == ["Acme", "Beta", "Zeta"]
        assert [w.role for w in view.workspaces] == ["owner", "member", "member"]

    async def test_identical_joined_at_is_broken_by_workspace_name(
        self, auth_use_cases, workspace_repo, workspace_member_repo
    ) -> None:
        # Two memberships written in one transaction can share a timestamp exactly;
        # without the name tiebreak the "first workspace" a client picks would flip
        # between two identical requests.
        reg = await auth_use_cases.register(EMAIL, PW, "Acme")
        acme_member = await workspace_member_repo.get(reg.workspace_id, reg.user_id)
        assert acme_member is not None
        for name in ("Zulu", "Alfa"):
            other = Workspace(name=name, owner_id=uuid4())
            await workspace_repo.save(other)
            await workspace_member_repo.save(
                WorkspaceMember(
                    workspace_id=other.id,
                    user_id=reg.user_id,
                    role=Role.VIEWER,
                    created_at=acme_member.created_at,
                )
            )

        view = await auth_use_cases.me(reg.user_id)

        assert [w.name for w in view.workspaces] == ["Acme", "Alfa", "Zulu"]

    async def test_membership_whose_workspace_is_missing_is_skipped(
        self, auth_use_cases, workspace_repo, workspace_member_repo
    ) -> None:
        # A dangling membership is a data-integrity problem; it must not cost the
        # caller their identity or their intact workspaces.
        reg = await auth_use_cases.register(EMAIL, PW, "Acme")
        ghost_id = uuid4()
        await workspace_member_repo.save(
            WorkspaceMember(
                workspace_id=ghost_id, user_id=reg.user_id, role=Role.MEMBER
            )
        )
        assert await workspace_repo.get_by_id(ghost_id) is None  # never saved

        view = await auth_use_cases.me(reg.user_id)

        assert view.email == EMAIL
        assert [w.workspace_id for w in view.workspaces] == [reg.workspace_id]

    async def test_unknown_user_raises_invalid_token(self, auth_use_cases) -> None:
        # A well-signed token whose subject no longer exists: the credential, not the
        # request, is what is wrong -> 401 (InvalidTokenError), never a 404.
        with pytest.raises(InvalidTokenError):
            await auth_use_cases.me(uuid4())

    async def test_deactivated_user_is_refused(self, auth_use_cases, user_repo) -> None:
        # `is_active` is *reported* in the view, but a console has no reason to read
        # it before rendering — so a deactivated account would otherwise get a fully
        # populated identity and a working shell. Refusing here is what makes the
        # flag mean something to a client that never checks it.
        reg = await auth_use_cases.register(EMAIL, PW, "Acme")

        user = await user_repo.get_by_id(reg.user_id)
        assert user is not None
        user.deactivate()
        await user_repo.save(user)

        with pytest.raises(UserInactiveError):
            await auth_use_cases.me(reg.user_id)


@pytest.mark.security
async def test_concurrent_refresh_claims_token_only_once(auth_use_cases, refresh_store):
    await auth_use_cases.register("race@example.com", "supersecret123", "Race")
    pair = await auth_use_cases.authenticate("race@example.com", "supersecret123")
    outcomes = await asyncio.gather(
        auth_use_cases.refresh(pair.refresh_token),
        auth_use_cases.refresh(pair.refresh_token),
        return_exceptions=True,
    )
    assert sum(isinstance(x, RevokedTokenError) for x in outcomes) == 1
    assert sum(not isinstance(x, Exception) for x in outcomes) == 1
    assert refresh_store.jtis == {}  # the replay also revokes the winning replacement


@pytest.mark.security
async def test_replay_revokes_replacement_before_rotation_returns(
    auth_use_cases, refresh_store, token_service, monkeypatch
):
    """Pause the winning response while a replay performs its theft response."""
    await auth_use_cases.register(EMAIL, PW, "Acme")
    original = await auth_use_cases.authenticate(EMAIL, PW)
    rotated, resume = asyncio.Event(), asyncio.Event()
    real_rotate = refresh_store.rotate

    async def delayed_rotate(*args):
        accepted = await real_rotate(*args)
        if accepted:
            rotated.set()
            await resume.wait()
        return accepted

    monkeypatch.setattr(refresh_store, "rotate", delayed_rotate)
    winner = asyncio.create_task(auth_use_cases.refresh(original.refresh_token))
    try:
        await asyncio.wait_for(rotated.wait(), 1)
        with pytest.raises(RevokedTokenError):
            await auth_use_cases.refresh(original.refresh_token)
        resume.set()
        replacement = await asyncio.wait_for(winner, 1)
        assert not await refresh_store.exists(
            token_service.decode(replacement.refresh_token).jti
        )
        assert refresh_store.jtis == {}
    finally:
        resume.set()
        if not winner.done():
            winner.cancel()
        await asyncio.gather(winner, return_exceptions=True)
