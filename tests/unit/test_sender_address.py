"""Unit tests for `parse_sender_address` (add-brevo-api-email-transport, design D4)."""

from __future__ import annotations

import pytest

from infrastructure.notifications.sender_address import parse_sender_address


class TestParseSenderAddress:
    def test_bare_address(self) -> None:
        # Scenario: Bare sender address.
        assert parse_sender_address("alerts@example.com") == ("", "alerts@example.com")

    def test_display_name(self) -> None:
        # Scenario: Sender address with a display name.
        assert parse_sender_address("Hookforge Alerts <alerts@example.com>") == (
            "Hookforge Alerts",
            "alerts@example.com",
        )

    def test_surrounding_whitespace_is_ignored(self) -> None:
        assert parse_sender_address("  alerts@example.com  ") == (
            "",
            "alerts@example.com",
        )

    @pytest.mark.parametrize(
        "value",
        [
            "",
            "not-an-address",
            "Hookforge <>",
            "a@",
            "@example.com",
            "a@b@example.com",
            "alerts@example.com\r\nBcc: x@example.com",
            "Hookforge\n <alerts@example.com>",
        ],
    )
    def test_unusable_values_return_none(self, value: str) -> None:
        assert parse_sender_address(value) is None
