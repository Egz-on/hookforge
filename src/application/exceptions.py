"""Application-layer (mechanism) exceptions.

These are auth *mechanism* errors (JWT), not business rules — that is why they
live here and not in `domain`. The TokenService port speaks in these terms;
infrastructure adapters translate library errors (e.g. PyJWT) into them.
"""


class ApplicationError(Exception):
    """Base exception for all application-layer errors."""


class TokenError(ApplicationError):
    """Base class for token mechanism errors."""


class InvalidTokenError(TokenError):
    """Raised when a token's signature, format, or type is invalid."""

    def __init__(self, message: str = "Invalid token") -> None:
        super().__init__(message)


class ExpiredTokenError(TokenError):
    """Raised when a token is well-formed but has expired."""

    def __init__(self, message: str = "Token has expired") -> None:
        super().__init__(message)


class RevokedTokenError(TokenError):
    """Raised when a token was revoked (its jti is no longer in the store)."""

    def __init__(self, message: str = "Token has been revoked") -> None:
        super().__init__(message)


class EmailDeliveryError(ApplicationError):
    """Raised by an email port adapter when the mail transport cannot deliver.

    Covers an unconfigured or unreachable mail server (refused connection, DNS,
    timeout, TLS), rejected credentials and a server that refuses the message. The
    message is fixed and client-safe on purpose: the adapter chains the transport
    error as `__cause__` for server-side debugging, but host, port, credentials and
    the server's reply never reach an API response.
    """

    def __init__(
        self,
        message: str = (
            "Email delivery is not configured or is temporarily unavailable, so no "
            "email was sent. Try again later, or ask an administrator to check the "
            "email settings."
        ),
    ) -> None:
        super().__init__(message)
