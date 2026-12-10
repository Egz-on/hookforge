"""Application constants - Centralized constant values."""


class RateLimitDefaults:
    RETRY_AFTER_SECONDS = 60


class WorkspaceLimits:
    ENDPOINTS = 100
    ALERT_RULES = 25


class Security:
    MIN_PASSWORD_LENGTH = 8
    MAX_PASSWORD_LENGTH = 128


class DatabaseDefaults:
    POSTGRES_PORT = 5432
    REDIS_PORT = 6379


class AlertDefaults:
    """Business defaults for alert rules (the single source for these limits)."""

    FAILURE_THRESHOLD = 5
    WINDOW_MINUTES = 60
    COOLDOWN_SECONDS = 3600  # a rule won't re-fire within this window of its last send


class MembershipDefaults:
    """RBAC role hierarchy — the single source for role ranking.

    Ascending privilege: viewer < member < admin < owner. Kept as plain strings
    (not the `Role` StrEnum) so this module stays import-free and the domain
    constants never depend on an entity; `Role.can_act_as` reads this order.
    """

    ROLE_ORDER: tuple[str, ...] = ("viewer", "member", "admin", "owner")


class InvitationDefaults:
    """Business defaults for workspace invitations (the single source for these)."""

    EXPIRY_HOURS = 72  # an invite link is valid for three days from creation
