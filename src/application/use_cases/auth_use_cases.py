"""Auth use cases — register, authenticate, refresh, logout.

One grouped use-case class for the auth resource: every auth operation the
application exposes lives here as a method. Each method is a self-contained
business action that orchestrates domain entities, ports, and repositories; it
owns no transport or persistence detail of its own (those sit behind the injected
interfaces).
"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from application.dtos.auth_dtos import (
    MeView,
    RegisterUserResult,
    TokenPair,
    WorkspaceMembershipView,
)
from application.exceptions import InvalidTokenError, RevokedTokenError
from application.ports.password_hasher import PasswordHasher
from application.ports.refresh_token_store import RefreshTokenStore
from application.ports.token_service import TokenService
from domain.entities.user import Email, Password, User
from domain.entities.workspace import Workspace
from domain.entities.workspace_member import Role, WorkspaceMember
from domain.exceptions.domain_exceptions import (
    InvalidCredentialsError,
    InvalidEmailError,
    UserAlreadyExistsError,
)
from domain.repositories.user_repository import UserRepository
from domain.repositories.workspace_member_repository import WorkspaceMemberRepository
from domain.repositories.workspace_repository import WorkspaceRepository


class AuthUseCases:
    def __init__(
        self,
        users: UserRepository,
        workspaces: WorkspaceRepository,
        members: WorkspaceMemberRepository,
        password_hasher: PasswordHasher,
        tokens: TokenService,
        refresh_store: RefreshTokenStore,
    ) -> None:
        self._users = users
        self._workspaces = workspaces
        self._members = members
        self._password_hasher = password_hasher
        self._tokens = tokens
        self._refresh_store = refresh_store

    async def register(
        self, email: str, password: str, workspace_name: str
    ) -> RegisterUserResult:
        email_vo = Email(email)  # raises InvalidEmailError (422)
        Password(password)  # validates length -> WeakPasswordError (422)

        if await self._users.get_by_email(email_vo) is not None:
            raise UserAlreadyExistsError(email_vo.value)

        user = User(
            email=email_vo,
            password_hash=await self._password_hasher.hash(password),
        )
        workspace = Workspace(name=workspace_name, owner_id=user.id)
        # The creator is also the first member, with the OWNER role — this is what
        # the membership-verified auth path resolves for a single-workspace user
        # (the same row the Phase-6 migration backfills for pre-existing workspaces).
        owner_member = WorkspaceMember(
            workspace_id=workspace.id, user_id=user.id, role=Role.OWNER
        )

        # NOTE: register must be atomic (user + workspace + owner membership). The
        # transaction boundary is an infrastructure concern — the composition root
        # wraps this call in a single unit of work. The use case only states the order.
        await self._users.save(user)
        await self._workspaces.save(workspace)
        await self._members.save(owner_member)

        return RegisterUserResult(user_id=user.id, workspace_id=workspace.id)

    async def authenticate(self, email: str, password: str) -> TokenPair:
        try:
            email_vo = Email(email)
        except InvalidEmailError:
            # A malformed email is just a failed login here — keep the response
            # identical to "unknown user" to avoid user enumeration.
            raise InvalidCredentialsError() from None

        user = await self._users.get_by_email(email_vo)
        if user is None or not await self._password_hasher.verify(
            password, user.password_hash
        ):
            raise InvalidCredentialsError()

        user.ensure_active()  # raises UserInactiveError (403)
        user.record_login()
        await self._users.save(user)

        return await self._issue_token_pair(user.id)

    async def refresh(self, refresh_token: str) -> TokenPair:
        claims = self._tokens.decode(refresh_token)  # Invalid/Expired -> mapped at edge
        if claims.token_type != "refresh":
            raise InvalidTokenError("Expected a refresh token")
        # Deactivation has to be enforced here, not only in `authenticate`.
        # Rotation re-issues a pair from the *token* alone, so without this check a
        # user who is deactivated mid-session keeps renewing indefinitely and
        # `deactivate()` revokes nothing — the account stays fully usable until the
        # refresh jti is revoked out of band. One extra read per rotation (~every 14
        # minutes per tab) is the price of making the flag mean something.
        #
        # Ordered before the revoke below so a refused refresh does not also consume
        # the presented token: the answer is 403 either way, and burning the jti
        # would turn a reversible deactivation into a forced re-login.
        user = await self._users.get_by_id(claims.user_id)
        if user is None:
            raise InvalidTokenError("Token subject no longer exists")
        user.ensure_active()  # raises UserInactiveError (403)

        # Consuming the old token and indexing its replacement must be one store
        # operation. Otherwise a concurrent replay can revoke every session in
        # the gap, then the winning request can publish a surviving replacement.
        return await self._issue_token_pair(claims.user_id, previous_jti=claims.jti)

    async def me(self, user_id: UUID) -> MeView:
        """Resolve the caller's own identity and every workspace they belong to.

        Deliberately does NOT resolve an "active" workspace. Picking one here would
        reproduce the ambiguity this method exists to remove: a multi-workspace caller
        has no active workspace until they choose one (X-Workspace-Id), so we return
        the whole set and let the client decide.
        """
        user = await self._users.get_by_id(user_id)
        if user is None:
            # Only reachable when a still-valid token outlives the user row it was
            # minted for. Rejected: a new UserNotFoundError -> 404, which would answer
            # "you do not exist" to a caller holding credentials we just accepted. The
            # honest failure is that the token no longer identifies anyone -> 401,
            # which is also the only status that makes a client drop it and sign in
            # again.
            raise InvalidTokenError("Token subject no longer exists")

        # Free here — the row is already loaded — and it closes the same gap
        # `refresh` does: `is_active` is reported in the view, but a client that
        # renders the console has no reason to read it, so a deactivated account
        # would otherwise get a fully populated identity and a working shell.
        user.ensure_active()  # raises UserInactiveError (403)

        memberships: list[WorkspaceMembershipView] = []
        for member in await self._members.list_for_user(user_id):
            # N+1: one get_by_id per membership. Deliberate — a user belongs to one
            # workspace in practice, so this loop runs once. The alternative is a bulk
            # `list_by_ids` method on WorkspaceRepository, which costs a port change
            # plus the SQLAlchemy implementation and every test fake; not worth it
            # until a caller actually holds enough memberships to notice.
            workspace = await self._workspaces.get_by_id(member.workspace_id)
            if workspace is None:
                # A membership pointing at a workspace row that is gone is a
                # data-integrity problem, not a reason to refuse the caller their own
                # identity — skip the dangling row instead of failing the whole call.
                continue
            memberships.append(
                WorkspaceMembershipView(
                    workspace_id=workspace.id,
                    name=workspace.name,
                    role=member.role.value,
                    joined_at=member.created_at,
                )
            )

        # `list_for_user` promises no order (the fake iterates a dict, the SQL repo has
        # no ORDER BY), and clients treat the first entry as the default workspace —
        # so sort here. Name breaks ties: two memberships created in the same
        # transaction (register) can share a timestamp exactly.
        memberships.sort(key=lambda m: (m.joined_at, m.name))

        return MeView(
            user_id=user.id,
            email=user.email.value,
            is_active=user.is_active,
            created_at=user.created_at,
            last_login_at=user.last_login_at,
            workspaces=tuple(memberships),
        )

    async def logout(self, refresh_token: str) -> None:
        claims = self._tokens.decode(refresh_token)
        if claims.token_type != "refresh":
            raise InvalidTokenError("Expected a refresh token")
        await self._refresh_store.revoke(claims.jti)

    async def _issue_token_pair(
        self, user_id: UUID, *, previous_jti: str | None = None
    ) -> TokenPair:
        """Mint an access+refresh pair and persist the refresh jti.

        Shared by `authenticate` and `refresh`. It stays a PRIVATE METHOD (not an
        Application Service) on purpose: the logic is reused only across methods of
        THIS use case, not across different use cases — so by our rule it does not
        graduate into `application/services/` yet.
        """
        access = self._tokens.create_access(user_id)
        refresh, jti = self._tokens.create_refresh(user_id)

        # Decode the freshly minted tokens to read their `exp` claim: the refresh
        # expiry drives the store TTL, the access expiry drives `expires_in`. This
        # keeps the use case free of any settings/clock-skew knowledge.
        refresh_claims = self._tokens.decode(refresh)
        if previous_jti is None:
            await self._refresh_store.store(jti, user_id, refresh_claims.expires_at)
        elif not await self._refresh_store.rotate(
            previous_jti, jti, user_id, refresh_claims.expires_at
        ):
            await self._refresh_store.revoke_all_for_user(user_id)
            raise RevokedTokenError()

        access_claims = self._tokens.decode(access)
        expires_in = int((access_claims.expires_at - datetime.now(UTC)).total_seconds())

        return TokenPair(
            access_token=access,
            refresh_token=refresh,
            expires_in=expires_in,
        )
