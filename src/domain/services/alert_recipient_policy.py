"""Operator-approved alert recipients; approval is per mailbox, never per domain."""

from collections.abc import Collection

from domain.exceptions.domain_exceptions import UnapprovedAlertDestinationError


def ensure_approved_alert_recipient(
    destination: str, approved_recipients: Collection[str]
) -> None:
    # Case-insensitive matching also prevents case variants from buying separate
    # cooldown budgets. No wildcard, substring, domain, or plus-alias expansion.
    if destination.casefold() not in approved_recipients:
        raise UnapprovedAlertDestinationError()
