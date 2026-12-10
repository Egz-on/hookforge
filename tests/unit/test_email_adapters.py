"""Transport-neutral email adapters (add-brevo-api-email-transport, design D2/D5).

`EmailNotificationSender` (alerts) and `TransactionalEmailSender` (invitations) run the
transport-independent checks — alert channel, approved recipient, header line breaks —
before any `MailTransport` is touched, so the checks hold for every transport. A
recording fake transport proves "no network activity": it counts calls.
"""

from __future__ import annotations

import pytest

from domain.entities.alert_rule import AlertChannel
from domain.exceptions.domain_exceptions import (
    InvalidAlertChannelError,
    UnapprovedAlertDestinationError,
)
from infrastructure.notifications.email_notification_sender import (
    EmailNotificationSender,
)
from infrastructure.notifications.mail_transport import MailTransport
from infrastructure.notifications.transactional_email_sender import (
    TransactionalEmailSender,
)


class _RecordingTransport(MailTransport):
    def __init__(self) -> None:
        self.calls: list[tuple[str, str, str]] = []

    async def send(self, to: str, subject: str, body: str) -> None:
        self.calls.append((to, subject, body))


@pytest.fixture
def transport() -> _RecordingTransport:
    return _RecordingTransport()


_APPROVED = ("ops@example.com",)
_INJECTED_RECIPIENT = "a@example.com\nBcc: b@example.com"
_INJECTED_SUBJECT = "Alert\r\nBcc: b@example.com"


class TestEmailNotificationSender:
    async def test_sends_an_approved_alert_through_the_transport(
        self, transport
    ) -> None:
        sender = EmailNotificationSender(transport, _APPROVED)
        await sender.send(AlertChannel.EMAIL, "ops@example.com", "subj", "rule 1: 5")
        assert transport.calls == [("ops@example.com", "subj", "rule 1: 5")]

    async def test_rejects_a_non_email_channel(self, transport) -> None:
        sender = EmailNotificationSender(transport, _APPROVED)
        with pytest.raises(InvalidAlertChannelError):
            await sender.send("slack", "ops@example.com", "s", "b")  # type: ignore[arg-type]
        assert transport.calls == []

    @pytest.mark.security
    @pytest.mark.parametrize("approved", [(), ("other@example.com",)])
    async def test_unapproved_alert_recipient_makes_no_transport_call(
        self, transport, approved
    ) -> None:
        # Scenario: Unapproved alert recipient (transport-independent half).
        sender = EmailNotificationSender(transport, approved)
        with pytest.raises(UnapprovedAlertDestinationError):
            await sender.send(AlertChannel.EMAIL, "ops@example.com", "s", "b")
        assert transport.calls == []

    async def test_approval_matching_ignores_case(self, transport) -> None:
        # Scenario: Approval matching ignores case.
        sender = EmailNotificationSender(transport, _APPROVED)
        await sender.send(AlertChannel.EMAIL, "Ops@Example.com", "s", "b")
        assert len(transport.calls) == 1

    @pytest.mark.security
    @pytest.mark.parametrize(
        ("to", "subject"),
        [(_INJECTED_RECIPIENT, "s"), ("ops@example.com", _INJECTED_SUBJECT)],
        ids=["recipient", "subject"],
    )
    async def test_line_break_in_a_header_field_is_a_caller_error(
        self, transport, to, subject
    ) -> None:
        # Scenarios: Line break in the recipient / Line break in the subject.
        approved = (*_APPROVED, _INJECTED_RECIPIENT.casefold())
        sender = EmailNotificationSender(transport, approved)
        with pytest.raises(ValueError, match="line break"):
            await sender.send(AlertChannel.EMAIL, to, subject, "b")
        assert transport.calls == []


class TestTransactionalEmailSender:
    async def test_passes_recipient_subject_and_body_through_verbatim(
        self, transport
    ) -> None:
        body = "Join: https://app.example.com/invitations/accept?token=abc123\n"
        await TransactionalEmailSender(transport).send(
            "new.member@example.com", "You've been invited", body
        )
        assert transport.calls == [
            ("new.member@example.com", "You've been invited", body)
        ]

    async def test_invitations_ignore_the_alert_recipient_list(self, transport) -> None:
        # Scenario: Invitations ignore the alert recipient list — the invitation
        # adapter has no approval list at all, so an empty one cannot block it.
        await TransactionalEmailSender(transport).send(
            "new.member@example.com", "invite", "link"
        )
        assert len(transport.calls) == 1

    @pytest.mark.security
    @pytest.mark.parametrize(
        ("to", "subject"),
        [(_INJECTED_RECIPIENT, "s"), ("new@example.com", _INJECTED_SUBJECT)],
        ids=["recipient", "subject"],
    )
    async def test_line_break_in_a_header_field_is_a_caller_error(
        self, transport, to, subject
    ) -> None:
        with pytest.raises(ValueError, match="line break"):
            await TransactionalEmailSender(transport).send(to, subject, "b")
        assert transport.calls == []
