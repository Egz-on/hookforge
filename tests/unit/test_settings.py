"""Unit tests for the pydantic settings."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from infrastructure.config.settings import (
    AuthSettings,
    DatabaseSettings,
    CelerySettings,
    EmailSettings,
    MetricsSettings,
    Settings,
    SmtpSettings,
    get_settings,
)


class TestAuthSettings:
    def test_secret_is_masked_in_repr(self) -> None:
        settings = AuthSettings(secret_key="topsecret-value-123")
        assert "topsecret-value-123" not in repr(settings)
        assert settings.secret_key.get_secret_value() == "topsecret-value-123"

    def test_algorithm_is_normalized_to_upper(self) -> None:
        assert AuthSettings(secret_key="x", algorithm="hs256").algorithm == "HS256"

    def test_insecure_algorithm_is_rejected(self) -> None:
        with pytest.raises(ValidationError):
            AuthSettings(secret_key="x", algorithm="none")


class TestDatabaseSettings:
    def test_url_uses_asyncpg_driver(self) -> None:
        assert DatabaseSettings().url.startswith("postgresql+asyncpg://")

    def test_url_percent_encodes_credentials(self) -> None:
        url = DatabaseSettings(user="u", password="p@ss:w/rd").url
        assert "p%40ss%3Aw%2Frd" in url
        assert "p@ss:w/rd" not in url


class TestGetSettings:
    def test_is_cached_singleton(self) -> None:
        assert get_settings() is get_settings()

    def test_exposes_composed_sub_settings(self) -> None:
        settings = get_settings()
        assert settings.auth.algorithm in {"HS256", "HS384", "HS512"}
        assert settings.ratelimit.login_max >= 1
        assert settings.database.url.startswith("postgresql+asyncpg://")


class TestRetrySettings:
    def test_production_retry_defaults_are_unchanged(self) -> None:
        assert CelerySettings(_env_file=None).retry_delays_seconds == (
            60,
            300,
            1800,
            7200,
        )

    def test_accelerated_retries_require_isolated_test_environment(self) -> None:
        fast = CelerySettings(retry_delays_seconds=(1, 2, 3, 4))
        with pytest.raises(ValidationError, match="ENVIRONMENT=test"):
            Settings(environment="production", celery=fast)
        assert Settings(
            environment="test", celery=fast
        ).celery.retry_delays_seconds == (1, 2, 3, 4)

    @pytest.mark.parametrize(
        "delays", [(0, 1, 2, 3), (-1, 1, 2, 3), (1, 2, 3, float("inf"))]
    )
    def test_invalid_delays_are_rejected(self, delays) -> None:
        with pytest.raises(ValidationError):
            CelerySettings(retry_delays_seconds=delays)


class TestMetricsSettings:
    def test_metrics_are_disabled_by_default(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # tests/conftest.py opts the test process in; production must stay opt-in.
        monkeypatch.delenv("METRICS_ENABLED", raising=False)
        assert MetricsSettings(_env_file=None).enabled is False


class TestEmailSettings:
    """add-brevo-api-email-transport — spec `email-delivery`, settings scenarios."""

    def test_default_transport_is_smtp(self, monkeypatch: pytest.MonkeyPatch) -> None:
        # Scenario: Default transport is SMTP (settings level).
        monkeypatch.delenv("EMAIL_TRANSPORT", raising=False)
        monkeypatch.delenv("EMAIL_BREVO_API_KEY", raising=False)
        settings = EmailSettings(_env_file=None)
        assert settings.transport == "smtp"
        assert settings.brevo_api_key.get_secret_value() == ""

    def test_reads_the_email_prefix(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setenv("EMAIL_TRANSPORT", "brevo_api")
        monkeypatch.setenv("EMAIL_BREVO_API_KEY", "xkeysib-env-key")
        settings = EmailSettings(_env_file=None)
        assert settings.transport == "brevo_api"
        assert settings.brevo_api_key.get_secret_value() == "xkeysib-env-key"

    def test_unknown_transport_value_is_rejected(self) -> None:
        # Scenario: Unknown transport value is rejected.
        with pytest.raises(ValidationError, match="transport"):
            EmailSettings(_env_file=None, transport="sendgrid")

    @pytest.mark.parametrize("key", ["", "   "])
    def test_brevo_transport_without_an_api_key(self, key: str) -> None:
        # Scenario: Brevo transport without an API key.
        with pytest.raises(ValidationError, match="EMAIL_BREVO_API_KEY"):
            EmailSettings(_env_file=None, transport="brevo_api", brevo_api_key=key)

    def test_api_key_is_masked_in_settings_output(self) -> None:
        # Scenario: API key is masked in settings output.
        settings = EmailSettings(
            _env_file=None, transport="brevo_api", brevo_api_key="xkeysib-test-123"
        )
        assert "xkeysib-test-123" not in repr(settings)
        assert "xkeysib-test-123" not in str(settings)

    def test_api_key_is_ignored_by_the_smtp_transport(self) -> None:
        # Scenario: API key is ignored by the SMTP transport.
        settings = EmailSettings(
            _env_file=None, transport="smtp", brevo_api_key="xkeysib-test-123"
        )
        assert settings.transport == "smtp"

    def test_root_settings_compose_email_settings(self) -> None:
        assert isinstance(Settings().email, EmailSettings)

    @pytest.mark.parametrize(
        "from_addr", ["not-an-address", "", "Hookforge <>", "a@", "@example.com"]
    )
    def test_unusable_sender_address(self, from_addr: str) -> None:
        # Scenario: Unusable sender address.
        with pytest.raises(ValidationError, match="SMTP_FROM_ADDR"):
            Settings(
                email=EmailSettings(
                    _env_file=None, transport="brevo_api", brevo_api_key="k"
                ),
                smtp=SmtpSettings(_env_file=None, from_addr=from_addr),
            )

    def test_unusable_sender_is_fine_for_smtp(self) -> None:
        # The sender check applies only to the Brevo transport.
        settings = Settings(
            email=EmailSettings(_env_file=None, transport="smtp"),
            smtp=SmtpSettings(_env_file=None, from_addr="not-an-address"),
        )
        assert settings.smtp.from_addr == "not-an-address"

    @pytest.mark.parametrize(
        "from_addr", ["alerts@example.com", "Hookforge Alerts <alerts@example.com>"]
    )
    def test_usable_sender_address_loads(self, from_addr: str) -> None:
        settings = Settings(
            email=EmailSettings(
                _env_file=None, transport="brevo_api", brevo_api_key="k"
            ),
            smtp=SmtpSettings(_env_file=None, from_addr=from_addr),
        )
        assert settings.email.transport == "brevo_api"

    def test_root_validation_error_does_not_echo_secrets(self, tmp_path) -> None:
        # A root after-validator error prints its raw input unless
        # hide_input_in_errors is set, and that input carries every variable read
        # from the .env file — other prefixes' secrets included (design D1).
        env_file = tmp_path / ".env"
        env_file.write_text(
            "AUTH_SECRET_KEY=topsecret-auth-value\n"
            "SMTP_PASSWORD=topsecret-smtp-value\n"
            "EMAIL_BREVO_API_KEY=xkeysib-topsecret-value\n"
            "ENVIRONMENT=production\n"
        )
        with pytest.raises(ValidationError) as info:
            Settings(
                _env_file=env_file,
                email=EmailSettings(
                    _env_file=None,
                    transport="brevo_api",
                    brevo_api_key="xkeysib-topsecret-value",
                ),
                smtp=SmtpSettings(_env_file=None, from_addr="not-an-address"),
            )
        message = str(info.value)
        assert "SMTP_FROM_ADDR" in message
        for secret in (
            "topsecret-auth-value",
            "topsecret-smtp-value",
            "xkeysib-topsecret-value",
        ):
            assert secret not in message

    def test_email_validation_error_does_not_echo_input(self) -> None:
        with pytest.raises(ValidationError) as info:
            EmailSettings(_env_file=None, transport="brevo_api", brevo_api_key="   ")
        assert "input_value" not in str(info.value)
