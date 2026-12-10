"""Base domain exceptions."""


class HookforgeError(Exception):
    """Base exception for all Hookforge domain errors."""


class UnapprovedAlertDestinationError(HookforgeError):
    def __init__(self) -> None:
        super().__init__(
            "Alert recipient is not approved. Ask the operator to add this address "
            "to SMTP_APPROVED_ALERT_RECIPIENTS."
        )


class WorkspaceQuotaExceededError(HookforgeError):
    """A bounded workspace collection cannot accept another resource."""

    def __init__(self, resource: str, limit: int) -> None:
        super().__init__(f"Workspace limit of {limit} {resource} reached")


class InvalidEndpointURLError(HookforgeError):
    """Raised when an invalid endpoint URL is provided."""

    def __init__(self, url: str) -> None:
        self.url = url
        super().__init__(
            f"Invalid endpoint URL: {url}. URL must start with http:// or https://"
        )


class UnsafeWebhookURLError(HookforgeError):
    """Raised when a webhook URL targets a blocked (non-public) address — SSRF defense.

    Maps to HTTP 422. The message is deliberately generic (never echoes the resolved
    IP) so it can't be used as an internal-network probe / DNS oracle.
    """

    def __init__(self, reason: str = "resolves to a non-public address") -> None:
        self.reason = reason
        # The client-facing message is CONSTANT. Interpolating `reason` would let a
        # caller distinguish "could not resolve host" (NXDOMAIN) from "resolves to a
        # non-public address" (exists, but internal) — exactly the DNS/existence oracle
        # this class's docstring promises not to be. `reason` stays on the instance for
        # server-side logging only.
        super().__init__("Webhook URL is not allowed")


class InvalidEventTypeError(HookforgeError):
    """Raised when an invalid event type is provided."""

    def __init__(self, event_type: str) -> None:
        self.event_type = event_type
        super().__init__(
            f"Invalid event type: {event_type}. Event type must be in 'resource.action' format."
        )


class MaxFailuresReachedError(HookforgeError):
    """Raised when an endpoint has reached its maximum failure count."""

    def __init__(self, message: str) -> None:
        super().__init__(message)


class EndpointInactiveError(HookforgeError):
    """Raised when an operation is attempted on an inactive endpoint."""

    def __init__(self, message: str) -> None:
        super().__init__(message)


class ApiKeyInactiveError(HookforgeError):
    """Raised when an operation is attempted with an inactive API key."""

    def __init__(self, message: str) -> None:
        super().__init__(message)


class ApiKeyExpiredError(HookforgeError):
    """Raised when an operation is attempted with an expired API key."""

    def __init__(self, message: str) -> None:
        super().__init__(message)


class UserAlreadyExistsError(HookforgeError):
    """Raised when registering a user whose email is already taken. Maps to HTTP 409."""

    def __init__(self, email: str) -> None:
        self.email = email
        super().__init__(f"User with email {email} already exists")


class UserInactiveError(HookforgeError):
    """Raised when an operation is attempted on an inactive user."""

    def __init__(self, message: str) -> None:
        super().__init__(message)


class InvalidEmailError(HookforgeError):
    """Raised when an invalid email is provided."""

    def __init__(self, email: str) -> None:
        self.email = email
        super().__init__(f"Invalid email: {email}")


class InvalidCredentialsError(HookforgeError):
    """Raised when login credentials are invalid.

    The message is intentionally generic (identical for an unknown email and a
    wrong password) to avoid user enumeration. Maps to HTTP 401.
    """

    def __init__(self, message: str = "Invalid email or password") -> None:
        super().__init__(message)


class WeakPasswordError(HookforgeError):
    """Raised when a password fails the length/strength rules. Maps to HTTP 422."""

    def __init__(self, message: str) -> None:
        super().__init__(message)


class ApiKeyNotFoundError(HookforgeError):
    """Raised when an API key does not exist or belongs to another workspace.

    The same error covers "missing" and "not yours" so a caller cannot probe which
    key ids exist across workspaces. Maps to HTTP 404.
    """

    def __init__(self, message: str = "API key not found") -> None:
        super().__init__(message)


class EndpointNotFoundError(HookforgeError):
    """Raised when an endpoint does not exist or belongs to another workspace.

    Same anti-enumeration shape as ApiKeyNotFoundError: "missing" and "not yours"
    are indistinguishable to the caller. Maps to HTTP 404.
    """

    def __init__(self, message: str = "Endpoint not found") -> None:
        super().__init__(message)


class MessageDeliveryNotFoundError(HookforgeError):
    """Raised when a delivery id points at a row (or its message/endpoint) that
    no longer exists — e.g. a stale id handed to the worker. Maps to HTTP 404.
    """

    def __init__(self, message: str = "Message delivery not found") -> None:
        super().__init__(message)


class DuplicateIdempotencyKeyError(HookforgeError):
    """Raised by the message repository when the (workspace_id, idempotency_key)
    unique key rejects a save — the backstop for two parallel dispatches racing
    past the app-level check. Never surfaces over HTTP: DispatchEvent catches it
    and returns the message that won the race.
    """

    def __init__(self, message: str = "Idempotency key already used") -> None:
        super().__init__(message)


class InvalidEventPayloadError(HookforgeError):
    """Raised when an event payload cannot be represented as JSON.

    Validated at dispatch entry so a poison payload fails the API call (422)
    instead of crashing every worker attempt at serialization time.
    """

    def __init__(self, message: str) -> None:
        super().__init__(message)


class AlertRuleInUseError(HookforgeError):
    def __init__(self) -> None:
        super().__init__(
            "Alert rule has notification history and cannot be deleted. Disable it instead."
        )


class EndpointInUseError(HookforgeError):
    """Raised when deleting an endpoint that still has delivery history.

    Delivery rows are audit data (RESTRICT, not CASCADE) — the delete fails
    rather than erasing history. Maps to HTTP 409.
    """

    def __init__(self, message: str = "Endpoint has delivery history") -> None:
        super().__init__(message)


class AlertRuleNotFoundError(HookforgeError):
    """Raised when an alert rule does not exist or belongs to another workspace.

    The same error covers "missing" and "not yours" so a caller cannot enumerate
    rule ids across workspaces. Maps to HTTP 404.
    """

    def __init__(self, message: str = "Alert rule not found") -> None:
        super().__init__(message)


class InvalidAlertChannelError(HookforgeError):
    """Raised for an unknown or unsupported alert channel. Maps to HTTP 422."""

    def __init__(self, channel: str) -> None:
        self.channel = channel
        super().__init__(f"Invalid or unsupported alert channel: {channel}")


class InvalidAlertDestinationError(HookforgeError):
    """Raised when an alert destination is malformed for its channel. Maps to HTTP 422."""

    def __init__(self, destination: str, channel: str) -> None:
        self.destination = destination
        self.channel = channel
        super().__init__(f"Invalid destination '{destination}' for channel {channel}")


class ReplayJobNotFoundError(HookforgeError):
    """Raised when a replay job does not exist or belongs to another workspace.

    The same error covers "missing" and "not yours" to avoid cross-workspace
    enumeration. Maps to HTTP 404.
    """

    def __init__(self, message: str = "Replay job not found") -> None:
        super().__init__(message)


class DeliveryNotReplayableError(HookforgeError):
    """Raised when replaying a delivery that is not in a terminal failed state.

    Only `failed` / `dead_letter` deliveries can be replayed; anything else (e.g.
    `pending`, `success`) is rejected. Maps to HTTP 409.
    """

    def __init__(self, message: str) -> None:
        super().__init__(message)


# --- Phase 6: membership, RBAC, and invitations ---


class NotAMemberError(HookforgeError):
    """Raised when the caller is not a member of the resolved workspace.

    Deliberately maps to HTTP 404 (never 403): a non-member must not learn whether
    the workspace exists — the same anti-enumeration rule the resource lookups use.
    `InsufficientRoleError` (403) is only for a *member* who lacks the *role*.
    """

    def __init__(self, message: str = "Workspace not found") -> None:
        super().__init__(message)


class InsufficientRoleError(HookforgeError):
    """Raised when a member's role is below the level an action requires.

    Distinct from NotAMemberError: the caller *is* a verified member but their role
    (e.g. `viewer` on a write, `member` on member-management) is too low. Maps to
    HTTP 403.
    """

    def __init__(self, message: str = "Insufficient role for this action") -> None:
        super().__init__(message)


class InvalidRoleError(HookforgeError):
    """Raised when a role string is not one of owner/admin/member/viewer.

    The Role analog of InvalidAlertChannelError: `Role.parse` translates the stdlib
    ValueError from an unknown enum value into this domain error so a bad role never
    leaks a bare library exception out of the use case. Maps to HTTP 422.
    """

    def __init__(self, role: str) -> None:
        self.role = role
        super().__init__(f"Invalid role: {role}")


class WorkspaceMemberNotFoundError(HookforgeError):
    """Raised when a membership `(workspace_id, user_id)` does not exist.

    Covers "no such member" for the member-management routes. Maps to HTTP 404.
    """

    def __init__(self, message: str = "Workspace member not found") -> None:
        super().__init__(message)


class DuplicateWorkspaceMemberError(HookforgeError):
    """Raised when adding a member who already belongs to the workspace.

    The backstop for the `(workspace_id, user_id)` composite key rejecting a second
    insert — the guarantee invitation-acceptance idempotency relies on. Maps to
    HTTP 409 when surfaced; the accept flow catches it and treats it as a no-op.
    """

    def __init__(self, message: str = "User is already a workspace member") -> None:
        super().__init__(message)


class CannotRemoveOwnerError(HookforgeError):
    """Raised on any attempt to break the single-owner invariant.

    Covers removing or demoting the workspace owner AND assigning the `owner` role
    to anyone else (via a role change or an invitation) — ownership transfer is a
    separate owner-only action, not modelled here. A data-dependent rule (it needs
    the workspace's `owner_id`), so it is a use-case guard rather than a coarse role
    gate. Maps to HTTP 409.
    """

    def __init__(
        self,
        message: str = "The workspace owner cannot be removed, demoted, or reassigned",
    ) -> None:
        super().__init__(message)


class InvitationNotFoundError(HookforgeError):
    """Raised when an invitation does not exist or belongs to another workspace.

    Same anti-enumeration shape as the other not-found errors: "missing" and
    "not yours" are indistinguishable to the caller. Maps to HTTP 404.
    """

    def __init__(self, message: str = "Invitation not found") -> None:
        super().__init__(message)


class InvitationExpiredError(HookforgeError):
    """Raised when accepting an invitation whose `expires_at` has passed.

    With no `status` column (erd.md §5), expiry — not a flag — is what invalidates
    an invite. Maps to HTTP 410 (Gone): the invitation existed but is no longer usable.
    """

    def __init__(self, message: str = "Invitation has expired") -> None:
        super().__init__(message)
