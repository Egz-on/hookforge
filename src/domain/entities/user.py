"""User entity with Email and Password value objects for authentication."""

from dataclasses import dataclass, field
from datetime import datetime, UTC
from uuid import UUID, uuid4
from domain.common.constants import Security
from domain.exceptions.domain_exceptions import (
    InvalidEmailError,
    UserInactiveError,
    WeakPasswordError,
)


@dataclass(frozen=True)
class Email:
    value: str

    def __post_init__(self) -> None:
        if "@" not in self.value or "." not in self.value:
            raise InvalidEmailError(self.value)


@dataclass(frozen=True)
class Password:
    """Transient plaintext password — validated, never persisted.

    Only the bcrypt hash is stored on `User`. Length bounds come from the domain
    `Security` constants (not infrastructure `Settings`), so this business rule
    stays inside the core. bcrypt's own 72-byte cap is a separate infrastructure
    concern handled in the hasher adapter, not here.
    """

    value: str

    def __post_init__(self) -> None:
        length = len(self.value)
        if length < Security.MIN_PASSWORD_LENGTH:
            raise WeakPasswordError(
                f"Password must be at least {Security.MIN_PASSWORD_LENGTH} characters"
            )
        if length > Security.MAX_PASSWORD_LENGTH:
            raise WeakPasswordError(
                f"Password must be at most {Security.MAX_PASSWORD_LENGTH} characters"
            )


@dataclass
class User:
    # Fields without defaults must come first (dataclass rule), so the
    # identity/audit fields with defaults follow the required ones.
    email: Email
    password_hash: str
    id: UUID = field(default_factory=uuid4)
    is_active: bool = True
    last_login_at: datetime | None = None
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))

    def record_login(self) -> None:
        self.last_login_at = datetime.now(UTC)

    def deactivate(self) -> None:
        self.is_active = False

    def activate(self) -> None:
        self.is_active = True

    def ensure_active(self) -> None:
        if not self.is_active:
            # No id in the message: the domain-exception handler returns `str(exc)`
            # verbatim as the response `detail`, and the frontend's login banner
            # prints any non-401 detail straight onto the sign-in form — so an
            # interpolated id here renders this account's internal UUID to whoever
            # is at the keyboard. The caller already knows which user it asked about.
            raise UserInactiveError("This account is not active")
