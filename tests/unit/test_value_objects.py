"""Unit tests for the domain value objects (Email, Password, AlertChannel, AlertDestination)."""

from __future__ import annotations

from dataclasses import FrozenInstanceError

import pytest

from domain.common.constants import Security
from domain.entities.alert_rule import AlertChannel, AlertDestination
from domain.entities.user import Email, Password
from domain.exceptions.domain_exceptions import (
    InvalidAlertDestinationError,
    InvalidEmailError,
    WeakPasswordError,
)


class TestEmail:
    def test_accepts_a_well_formed_address(self) -> None:
        assert Email("alice@example.com").value == "alice@example.com"

    @pytest.mark.parametrize("bad", ["no-at-sign.com", "no-dot@localhost", "plain"])
    def test_rejects_malformed_addresses(self, bad: str) -> None:
        with pytest.raises(InvalidEmailError):
            Email(bad)

    def test_is_frozen(self) -> None:
        email = Email("alice@example.com")
        with pytest.raises(FrozenInstanceError):
            email.value = "bob@example.com"  # type: ignore[misc]


class TestPassword:
    def test_accepts_a_password_within_bounds(self) -> None:
        value = "x" * Security.MIN_PASSWORD_LENGTH
        assert Password(value).value == value

    def test_rejects_too_short(self) -> None:
        with pytest.raises(WeakPasswordError):
            Password("x" * (Security.MIN_PASSWORD_LENGTH - 1))

    def test_rejects_too_long(self) -> None:
        with pytest.raises(WeakPasswordError):
            Password("x" * (Security.MAX_PASSWORD_LENGTH + 1))


class TestAlertChannel:
    def test_email_round_trips_to_its_string_value(self) -> None:
        assert AlertChannel.EMAIL == "email"
        assert AlertChannel("email") is AlertChannel.EMAIL

    def test_unknown_value_is_rejected(self) -> None:
        with pytest.raises(ValueError):
            AlertChannel("carrier-pigeon")


class TestAlertDestination:
    def test_accepts_a_well_formed_email(self) -> None:
        dest = AlertDestination("ops@example.com", AlertChannel.EMAIL)
        assert dest.value == "ops@example.com"
        assert dest.channel is AlertChannel.EMAIL

    @pytest.mark.parametrize("bad", ["no-at-sign.com", "no-dot@localhost", "plain"])
    def test_rejects_malformed_email(self, bad: str) -> None:
        with pytest.raises(InvalidAlertDestinationError):
            AlertDestination(bad, AlertChannel.EMAIL)

    def test_is_frozen(self) -> None:
        dest = AlertDestination("ops@example.com", AlertChannel.EMAIL)
        with pytest.raises(FrozenInstanceError):
            dest.value = "other@example.com"  # type: ignore[misc]
