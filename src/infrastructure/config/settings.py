"""Application settings (pydantic-settings).

Composed from per-concern sub-settings (database / redis / auth / rate limit),
each reading its own ``ENV_PREFIX``. ``get_settings()`` is the single cached
entry point used by the composition root and adapters.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import quote

from pydantic import AliasChoices, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from domain.common.constants import AlertDefaults, DatabaseDefaults

# Anchor .env to the repo root so settings load regardless of the process CWD
# (uvicorn / pytest / alembic may run from any directory). In Docker the file is
# absent and env vars are injected directly — pydantic-settings skips a missing file.
_ENV_FILE = Path(__file__).resolve().parents[3] / ".env"

# JWT algorithms we accept. "none" (unsigned tokens) is always rejected.
_ALLOWED_JWT_ALGORITHMS = {"HS256", "HS384", "HS512"}


class DatabaseSettings(BaseSettings):
    """Database configuration (env prefix ``DB_``)."""

    model_config = SettingsConfigDict(
        env_prefix="DB_",
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    host: str = Field(default="localhost", description="Database host")
    port: int = Field(
        default=DatabaseDefaults.POSTGRES_PORT, description="Database port"
    )
    name: str = Field(default="hookforge_db", description="Database name")
    user: str = Field(default="hookforge", description="Database user")
    password: str = Field(default="hookforge123", description="Database password")
    database_url: str | None = Field(
        default=None,
        validation_alias=AliasChoices("DATABASE_URL", "database_url"),
        description="Full async database URL override (must use +asyncpg)",
    )
    # Explicit connection-pool sizing. Each process owns its own pool, so the total
    # fan-out is (N_api_pods + N_workers) x (pool_size + max_overflow) against Postgres
    # `max_connections`; size these per replica count and front Postgres with PgBouncer
    # at scale (faza6 §I / Decision #14).
    pool_size: int = Field(
        default=5, description="Persistent connections kept open per process"
    )
    max_overflow: int = Field(
        default=10, description="Extra connections opened beyond pool_size under load"
    )
    pool_timeout: int = Field(
        default=30, description="Seconds to wait for a pooled connection before failing"
    )
    pool_recycle: int = Field(
        default=1800,
        description="Recycle a connection after this many seconds (-1 disables)",
    )

    @property
    def url(self) -> str:
        """Async SQLAlchemy URL. `+asyncpg` is required for the async engine."""
        if self.database_url:
            return self.database_url
        user = quote(self.user, safe="")
        password = quote(self.password, safe="")
        return (
            f"postgresql+asyncpg://{user}:{password}"
            f"@{self.host}:{self.port}/{self.name}"
        )


class RedisSettings(BaseSettings):
    """Redis configuration (env prefix ``REDIS_``)."""

    model_config = SettingsConfigDict(
        env_prefix="REDIS_",
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    host: str = Field(default="localhost", description="Redis host")
    port: int = Field(default=DatabaseDefaults.REDIS_PORT, description="Redis port")
    db: int = Field(default=0, description="Redis database number")
    password: str | None = Field(default=None, description="Redis password")
    socket_timeout_seconds: float = Field(
        default=5.0,
        description="Socket read/connect timeout for the shared Redis client — bounds "
        "a stalled command (e.g. a live-stream PUBLISH) so it can't pin its caller",
    )

    redis_url: str | None = Field(
        default=None,
        validation_alias=AliasChoices("REDIS_URL", "redis_url"),
        description="Full Redis URL override (e.g. injected by a managed provider); "
        "takes precedence over host/port/db/password",
    )

    @property
    def url(self) -> str:
        """Redis connection URL."""
        if self.redis_url:
            return self.redis_url
        auth = f":{self.password}@" if self.password else ""
        return f"redis://{auth}{self.host}:{self.port}/{self.db}"


class AuthSettings(BaseSettings):
    """Authentication and security settings (env prefix ``AUTH_``)."""

    model_config = SettingsConfigDict(
        env_prefix="AUTH_",
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    secret_key: SecretStr = Field(description="JWT signing secret (required)")
    algorithm: str = Field(default="HS256", description="JWT algorithm")
    access_token_ttl: int = Field(default=900, description="Access token TTL (seconds)")
    refresh_token_ttl: int = Field(
        default=604800, description="Refresh token TTL (seconds)"
    )
    bcrypt_rounds: int = Field(default=12, description="bcrypt cost factor")

    @field_validator("algorithm")
    @classmethod
    def validate_algorithm(cls, v: str) -> str:
        """Reject insecure/unsupported JWT algorithms; normalize case (hs256 -> HS256)."""
        normalized = v.upper()
        if normalized not in _ALLOWED_JWT_ALGORITHMS:
            raise ValueError(f"Insecure or unsupported JWT algorithm: {v!r}")
        return normalized


class RateLimitSettings(BaseSettings):
    """Rate limit windows (env prefix ``RATELIMIT_``).

    Each limit is two ints (`max` requests per `window` seconds), matching the
    ``RateLimiter.check(key, limit, window_seconds)`` port signature.
    """

    model_config = SettingsConfigDict(
        env_prefix="RATELIMIT_",
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    login_max: int = Field(
        default=5, description="Max login attempts per window (per account)"
    )
    login_window: int = Field(default=60, description="Login window (seconds)")
    login_ip_max: int = Field(
        default=100,
        description=(
            "Max login attempts per window from one client IP. A volume cap, not a "
            "credential-guessing cap: behind the BFF every request arrives from the "
            "Next server, so this key is shared by all users and must sit well above "
            "login_max or one client locks out the whole deployment."
        ),
    )
    api_max: int = Field(
        default=100, description="Max API calls per window (per workspace)"
    )
    api_window: int = Field(default=60, description="API window (seconds)")


class CelerySettings(BaseSettings):
    """Celery broker/beat configuration (env prefix ``CELERY_``)."""

    model_config = SettingsConfigDict(
        env_prefix="CELERY_",
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    broker_url: str | None = Field(
        default=None,
        description="Explicit Celery broker URL override (else built from Redis + broker_db)",
    )
    broker_db: int = Field(
        default=1,
        description="Redis logical DB for the broker — MUST differ from REDIS_DB "
        "(db 0) so flushing the broker never wipes refresh tokens / rate-limit state",
    )
    scan_interval_seconds: float = Field(
        default=30.0, description="Beat interval for the pending-retries scan"
    )
    scan_batch_size: int = Field(
        default=500, description="Max due retries claimed per Beat scan"
    )
    retry_delays_seconds: tuple[float, float, float, float] = Field(
        default=(60, 300, 1800, 7200),
        description="Four retry delays; overrides allowed only in ENVIRONMENT=test",
    )

    @field_validator("retry_delays_seconds")
    @classmethod
    def positive_retry_delays(
        cls, value: tuple[float, float, float, float]
    ) -> tuple[float, float, float, float]:
        import math

        if any(not math.isfinite(delay) or delay <= 0 for delay in value):
            raise ValueError("Retry delays must be finite and positive")
        return value

    publish_timeout_seconds: float = Field(
        default=10.0,
        description="Broker socket timeout for enqueue — bounds a stalled publish",
    )
    alert_eval_interval_seconds: float = Field(
        default=300.0, description="Beat interval for the alert-rule evaluation sweep"
    )
    active_endpoints_refresh_seconds: float = Field(
        default=60.0,
        description="Beat interval for refreshing the active_endpoints_count gauge",
    )
    stats_rollup_hour_utc: int = Field(
        default=1,
        description="Hour (UTC) the daily rollup Beat job runs — after midnight, so "
        "the previous day is complete before it is sealed",
    )


class HttpSettings(BaseSettings):
    """Outbound webhook HTTP client settings (env prefix ``HTTP_``)."""

    model_config = SettingsConfigDict(
        env_prefix="HTTP_",
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    connect_timeout: float = Field(
        default=5.0, description="TCP/TLS connect timeout (seconds)"
    )
    total_timeout: float = Field(
        default=10.0, description="Total request timeout (seconds)"
    )
    allow_private_targets: bool = Field(
        default=False,
        description="Allow webhook endpoints resolving to private/loopback/link-local "
        "addresses (self-hosters delivering to internal receivers). When true the SSRF "
        "guard is disabled — leave false in any multi-tenant / internet-facing deployment.",
    )


class SmtpSettings(BaseSettings):
    """SMTP configuration for alert email (env prefix ``SMTP_``).

    All fields default so importing Settings never requires SMTP env; a deployment
    that actually sends alerts sets host/credentials. The password is a ``SecretStr``
    and is never logged (the notifier only emits ids + counts).
    """

    model_config = SettingsConfigDict(
        env_prefix="SMTP_",
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    host: str = Field(default="localhost", description="SMTP server host")
    port: int = Field(default=587, description="SMTP server port (587 = STARTTLS)")
    username: str = Field(default="", description="SMTP username (empty = no auth)")
    password: SecretStr = Field(
        default=SecretStr(""), description="SMTP password (never logged)"
    )
    from_addr: str = Field(
        default="alerts@hookforge.local", description="Envelope/From address"
    )
    use_tls: bool = Field(
        default=True, description="Upgrade the connection with STARTTLS before auth"
    )
    approved_alert_recipients: tuple[str, ...] = Field(
        default=(),
        description="JSON array of operator-approved exact alert mailboxes; empty denies alerts. Invitations are unaffected.",
    )

    @field_validator("approved_alert_recipients")
    @classmethod
    def normalize_approved_alert_recipients(
        cls, values: tuple[str, ...]
    ) -> tuple[str, ...]:
        from domain.entities.alert_rule import AlertChannel, AlertDestination
        from domain.exceptions.domain_exceptions import InvalidAlertDestinationError

        recipients = tuple(dict.fromkeys(value.strip().casefold() for value in values))
        for value in recipients:
            try:
                AlertDestination(value, AlertChannel.EMAIL)
            except InvalidAlertDestinationError as exc:
                raise ValueError(
                    "Approved alert recipients must be exact email addresses"
                ) from exc
            if "*" in value:
                raise ValueError(
                    "Wildcards are not allowed in approved alert recipients"
                )
        return recipients

    @model_validator(mode="after")
    def reject_cleartext_auth(self) -> SmtpSettings:
        """Never let credentials be sent over an unencrypted connection.

        STARTTLS is gated on ``use_tls`` but ``login()`` fires whenever a username is
        set, so ``use_tls=False`` + credentials would transmit the SMTP AUTH command
        (username + password) in cleartext. Refuse that combination at load time.
        """
        if self.username and not self.use_tls:
            raise ValueError(
                "SMTP_USERNAME is set but SMTP_USE_TLS is false: refusing to send "
                "credentials over an unencrypted connection. Enable TLS or clear the "
                "username."
            )
        return self


class EmailSettings(BaseSettings):
    """How email leaves the process (env prefix ``EMAIL_``).

    ``transport`` picks the mail transport for *both* alert notifications and
    invitations: ``smtp`` (default — the ``SMTP_*`` settings, unchanged) or
    ``brevo_api`` (Brevo's HTTPS API, for hosts that block outbound SMTP). The sender
    and the approved alert recipients keep their ``SMTP_`` names for every transport.
    ``hide_input_in_errors`` keeps a validation error from printing raw input, which
    would include the API key and anything else read from the ``.env`` file.
    """

    model_config = SettingsConfigDict(
        env_prefix="EMAIL_",
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
        hide_input_in_errors=True,
    )

    transport: Literal["smtp", "brevo_api"] = Field(
        default="smtp",
        description="Mail transport: smtp (SMTP_* settings) or brevo_api (Brevo HTTPS API)",
    )
    brevo_api_key: SecretStr = Field(
        default=SecretStr(""),
        description="Brevo API key; required when EMAIL_TRANSPORT=brevo_api (never logged)",
    )

    @model_validator(mode="after")
    def require_brevo_api_key(self) -> EmailSettings:
        if (
            self.transport == "brevo_api"
            and not self.brevo_api_key.get_secret_value().strip()
        ):
            raise ValueError(
                "EMAIL_BREVO_API_KEY is required when EMAIL_TRANSPORT=brevo_api"
            )
        return self


class AppSettings(BaseSettings):
    """Application-level settings (env prefix ``APP_``).

    ``public_base_url`` is the externally-reachable origin used to build user-facing
    links (e.g. the invitation accept link the InvitationUseCases emails); it is a
    transport/config fact injected into the use case as a plain string, never read
    from inside the application layer.
    """

    model_config = SettingsConfigDict(
        env_prefix="APP_",
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    public_base_url: str = Field(
        default="http://localhost:8000",
        description="Public base URL for user-facing links (invitation accept, etc.)",
    )
    docs_enabled: bool = Field(
        default=True,
        description="Serve /docs, /redoc and /openapi.json. Set APP_DOCS_ENABLED=false "
        "on any deployment that must not publish its API schema",
    )


class LoggingSettings(BaseSettings):
    """Structured-logging config (env prefix ``LOGGING_``)."""

    model_config = SettingsConfigDict(
        env_prefix="LOGGING_",
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    level: str = Field(default="INFO", description="Root log level (e.g. INFO, DEBUG)")
    # Named `json_logs` (not `json`) to avoid shadowing pydantic's BaseModel.json.
    json_logs: bool = Field(
        default=True,
        description="Emit JSON logs to stdout (production); false = console renderer (dev)",
    )


class SentrySettings(BaseSettings):
    """Sentry error tracking (env prefix ``SENTRY_``). Unset DSN disables it."""

    model_config = SettingsConfigDict(
        env_prefix="SENTRY_",
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    dsn: SecretStr = Field(
        default=SecretStr(""), description="Sentry DSN (empty = Sentry disabled)"
    )
    environment: str = Field(
        default="development", description="Sentry environment tag"
    )
    traces_sample_rate: float = Field(
        default=0.0, description="Performance-tracing sample rate [0.0, 1.0]"
    )


class MetricsSettings(BaseSettings):
    """Prometheus metrics config (env prefix ``METRICS_``)."""

    model_config = SettingsConfigDict(
        env_prefix="METRICS_",
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    enabled: bool = Field(
        default=False, description="Opt in to /metrics only on a private listener"
    )
    # The Celery worker has no HTTP server of its own (faza6 §K): it starts a tiny
    # exposition server on this port so Prometheus can scrape the worker-origin series
    # (webhook_deliveries_total, …). Kept off the public data-plane at deploy time.
    worker_port: int = Field(
        default=9100,
        description="Port the Celery worker exposes its Prometheus /metrics on",
    )


class SecuritySettings(BaseSettings):
    """Security-response-header config (env prefix ``SECURITY_``)."""

    model_config = SettingsConfigDict(
        env_prefix="SECURITY_",
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    hsts_enabled: bool = Field(
        default=True,
        description="Send Strict-Transport-Security (only honoured over HTTPS)",
    )
    hsts_max_age: int = Field(
        default=31_536_000, description="HSTS max-age in seconds (default 1 year)"
    )
    hsts_include_subdomains: bool = Field(
        default=True, description="Add includeSubDomains to the HSTS header"
    )
    # A JSON API needs nothing; the strictest policy that still lets the interactive
    # docs (Swagger/ReDoc) load is applied by exempting those paths in the middleware.
    csp: str = Field(
        default="default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        description="Content-Security-Policy for non-docs responses",
    )


class Settings(BaseSettings):
    """Root settings composing every concern."""

    model_config = SettingsConfigDict(
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
        # A root validator error would otherwise print its raw input, which includes
        # every variable read from the .env file — other prefixes' secrets included.
        hide_input_in_errors=True,
    )

    debug: bool = Field(default=False, description="Enable SQL echo / verbose mode")
    environment: str = Field(
        default="development", description="Deployment environment"
    )
    # Env names match the plan verbatim (root settings have no prefix, and
    # pydantic-settings matching is case-insensitive): SIGNATURE_TOLERANCE_SECONDS,
    # MAX_RESPONSE_BODY_BYTES.
    signature_tolerance_seconds: int = Field(
        default=300,
        description="Receiver-side replay window for the signed timestamp (seconds)",
    )
    max_response_body_bytes: int = Field(
        default=4096,
        description="Truncate webhook response bodies to this size before logging",
    )
    max_request_body_bytes: int = Field(
        default=1_048_576,  # 1 MiB
        description="Reject inbound request bodies larger than this (413) — bounds "
        "the event payload so one request can't exhaust memory",
    )
    alert_cooldown_seconds: int = Field(
        default=AlertDefaults.COOLDOWN_SECONDS,
        description="A fired alert rule won't re-notify within this window of its "
        "last successful send",
    )

    database: DatabaseSettings = Field(default_factory=DatabaseSettings)
    redis: RedisSettings = Field(default_factory=RedisSettings)
    # pydantic-settings loads the required `secret_key` from the env at runtime;
    # mypy can't see that, so the zero-arg factory needs an ignore here.
    auth: AuthSettings = Field(default_factory=AuthSettings)  # type: ignore[arg-type]
    ratelimit: RateLimitSettings = Field(default_factory=RateLimitSettings)
    celery: CelerySettings = Field(default_factory=CelerySettings)
    http: HttpSettings = Field(default_factory=HttpSettings)
    smtp: SmtpSettings = Field(default_factory=SmtpSettings)
    email: EmailSettings = Field(default_factory=EmailSettings)
    app: AppSettings = Field(default_factory=AppSettings)
    logging: LoggingSettings = Field(default_factory=LoggingSettings)
    sentry: SentrySettings = Field(default_factory=SentrySettings)
    metrics: MetricsSettings = Field(default_factory=MetricsSettings)
    security: SecuritySettings = Field(default_factory=SecuritySettings)

    @model_validator(mode="after")
    def restrict_accelerated_retries(self) -> Settings:
        if self.environment != "test" and self.celery.retry_delays_seconds != (
            60,
            300,
            1800,
            7200,
        ):
            raise ValueError("Retry timing overrides require ENVIRONMENT=test")
        return self

    @model_validator(mode="after")
    def require_brevo_sender_address(self) -> Settings:
        """The Brevo API needs a parseable sender; fail at load, not on every send.

        Lives on the root because only it sees both ``EMAIL_`` and ``SMTP_`` settings.
        """
        from infrastructure.notifications.sender_address import parse_sender_address

        if (
            self.email.transport == "brevo_api"
            and parse_sender_address(self.smtp.from_addr) is None
        ):
            raise ValueError(
                "SMTP_FROM_ADDR must contain an email address when "
                "EMAIL_TRANSPORT=brevo_api"
            )
        return self


@lru_cache
def get_settings() -> Settings:
    """Return the process-wide settings singleton (clear with `.cache_clear()` in tests)."""
    return Settings()
