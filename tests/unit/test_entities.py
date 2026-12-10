"""Unit tests for domain entity behavior (User, ApiKey, MessageDelivery, AlertRule, ReplayJob, AlertNotification)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from domain.entities.alert_notification import (
    AlertNotification,
    AlertNotificationStatus,
)
from domain.entities.alert_rule import AlertChannel, AlertDestination, AlertRule
from domain.entities.api_key import ApiKey
from domain.entities.message_delivery import (
    RETRY_DELAYS_SECONDS,
    DeliveryStatus,
    MessageDelivery,
)
from domain.entities.replay_job import ReplayJob
from domain.entities.user import Email, User
from domain.exceptions.domain_exceptions import (
    ApiKeyExpiredError,
    ApiKeyInactiveError,
    UserInactiveError,
)


def _user() -> User:
    return User(email=Email("alice@example.com"), password_hash="hash")


class TestUser:
    def test_record_login_sets_aware_utc_timestamp(self) -> None:
        user = _user()
        assert user.last_login_at is None
        user.record_login()
        assert user.last_login_at is not None
        assert user.last_login_at.tzinfo is not None  # timezone-aware

    def test_ensure_active_passes_when_active(self) -> None:
        _user().ensure_active()  # does not raise

    def test_ensure_active_raises_when_inactive(self) -> None:
        user = _user()
        user.deactivate()
        with pytest.raises(UserInactiveError):
            user.ensure_active()

    def test_activate_reactivates(self) -> None:
        user = _user()
        user.deactivate()
        user.activate()
        user.ensure_active()  # does not raise


def _api_key(**kw: object) -> ApiKey:
    return ApiKey(workspace_id=_user().id, key_hash="h", name="k", **kw)  # type: ignore[arg-type]


class TestApiKey:
    def test_validate_passes_when_active_and_not_expired(self) -> None:
        _api_key().validate()  # does not raise

    def test_validate_raises_when_inactive(self) -> None:
        key = _api_key(is_active=False)
        with pytest.raises(ApiKeyInactiveError):
            key.validate()

    def test_validate_raises_when_expired(self) -> None:
        key = _api_key(expires_at=datetime.now(UTC) - timedelta(seconds=1))
        with pytest.raises(ApiKeyExpiredError):
            key.validate()

    def test_validate_passes_when_expiry_in_future(self) -> None:
        _api_key(expires_at=datetime.now(UTC) + timedelta(hours=1)).validate()

    def test_record_usage_sets_last_used_at(self) -> None:
        key = _api_key()
        assert key.last_used_at is None
        key.record_usage()
        assert key.last_used_at is not None

    def test_revoke_deactivates(self) -> None:
        key = _api_key()
        key.revoke()
        assert key.is_active is False


def _delivery(**kw: object) -> MessageDelivery:
    return MessageDelivery(webhook_message_id=uuid4(), endpoint_id=uuid4(), **kw)  # type: ignore[arg-type]


class TestMessageDeliveryRetryMath:
    """The retry boundary semantics: 1 initial try + 4 retries = 5 attempts total."""

    def test_can_retry_true_at_boundary(self) -> None:
        # attempt_count == len(RETRY_DELAYS_SECONDS) is the LAST retryable state.
        assert _delivery(attempt_count=len(RETRY_DELAYS_SECONDS)).can_retry() is True

    def test_can_retry_false_past_boundary(self) -> None:
        assert (
            _delivery(attempt_count=len(RETRY_DELAYS_SECONDS) + 1).can_retry() is False
        )

    @pytest.mark.parametrize("attempt", [1, 2, 3, 4])
    def test_schedule_retry_uses_the_delay_for_the_attempt(self, attempt: int) -> None:
        delivery = _delivery(attempt_count=attempt)
        before = datetime.now(UTC)

        next_retry = delivery.schedule_retry()

        assert next_retry is not None
        expected = before + timedelta(seconds=RETRY_DELAYS_SECONDS[attempt - 1])
        assert abs((next_retry - expected).total_seconds()) < 5
        assert delivery.status == DeliveryStatus.PENDING

    def test_schedule_retry_returns_none_when_exhausted(self) -> None:
        delivery = _delivery(attempt_count=len(RETRY_DELAYS_SECONDS) + 1)
        assert delivery.schedule_retry() is None

    def test_begin_attempt_increments_and_clears_next_retry(self) -> None:
        delivery = _delivery(next_retry_at=datetime.now(UTC))
        assert delivery.begin_attempt() == 1
        assert delivery.attempt_count == 1
        assert delivery.next_retry_at is None

    def test_mark_dead_letter_finalizes(self) -> None:
        delivery = _delivery(attempt_count=5)
        delivery.mark_dead_letter()
        assert delivery.status == DeliveryStatus.DEAD_LETTER
        assert delivery.completed_at is not None
        assert delivery.next_retry_at is None


def _alert_rule(**kw: object) -> AlertRule:
    defaults: dict[str, object] = {
        "workspace_id": uuid4(),
        "failure_threshold": 3,
        "window_minutes": 60,
        "channel": AlertChannel.EMAIL,
        "destination": AlertDestination("ops@example.com", AlertChannel.EMAIL),
    }
    defaults.update(kw)
    return AlertRule(**defaults)  # type: ignore[arg-type]


class TestAlertRule:
    def test_should_fire_below_threshold_is_false(self) -> None:
        assert _alert_rule(failure_threshold=3).should_fire(2) is False

    def test_should_fire_at_threshold_is_true(self) -> None:
        assert _alert_rule(failure_threshold=3).should_fire(3) is True

    def test_should_fire_above_threshold_is_true(self) -> None:
        assert _alert_rule(failure_threshold=3).should_fire(4) is True

    def test_endpoint_id_defaults_to_none_for_workspace_wide_rule(self) -> None:
        assert _alert_rule().endpoint_id is None

    def test_deactivate_then_activate(self) -> None:
        rule = _alert_rule()
        rule.deactivate()
        assert rule.is_active is False
        rule.activate()
        assert rule.is_active is True

    def test_created_at_is_timezone_aware(self) -> None:
        assert _alert_rule().created_at.tzinfo is not None


class TestReplayJob:
    def test_is_a_thin_audit_record(self) -> None:
        original, new = uuid4(), uuid4()
        job = ReplayJob(
            workspace_id=uuid4(),
            actor_user_id=uuid4(),
            original_delivery_id=original,
            new_delivery_id=new,
        )
        assert job.original_delivery_id == original
        assert job.new_delivery_id == new
        assert job.created_at.tzinfo is not None


class TestAlertNotification:
    def test_message_delivery_id_defaults_to_none_for_windowed_alert(self) -> None:
        note = AlertNotification(
            alert_rule_id=uuid4(), status=AlertNotificationStatus.SENT
        )
        assert note.message_delivery_id is None
        assert note.sent_at.tzinfo is not None
