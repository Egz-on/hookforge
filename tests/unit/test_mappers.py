"""Unit tests for the domain <-> ORM mappers (pure functions, no DB session)."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

from datetime import timedelta

from domain.entities.api_key import ApiKey
from domain.entities.audit_log import AuditLog
from domain.entities.delivery_attempt import DeliveryAttempt
from domain.entities.endpoint import Endpoint, EndpointURL, EventType
from domain.entities.invitation import Invitation
from domain.entities.message_delivery import DeliveryStatus, MessageDelivery
from domain.entities.user import Email, User
from domain.entities.webhook_message import WebhookMessage
from domain.entities.workspace import Workspace
from domain.entities.workspace_member import Role, WorkspaceMember
from infrastructure.database.models import UserModel
from infrastructure.database.repositories.mappers import (
    api_key_to_domain,
    api_key_to_model,
    audit_log_to_domain,
    audit_log_to_model,
    delivery_attempt_to_domain,
    delivery_attempt_to_model,
    endpoint_subscription_models,
    endpoint_to_domain,
    endpoint_to_model,
    invitation_to_domain,
    invitation_to_model,
    message_delivery_to_domain,
    message_delivery_to_model,
    user_to_domain,
    user_to_model,
    webhook_message_to_domain,
    webhook_message_to_model,
    workspace_member_to_domain,
    workspace_member_to_model,
    workspace_to_domain,
    workspace_to_model,
)


def test_user_round_trip_flattens_and_rebuilds_email_vo() -> None:
    user = User(email=Email("alice@example.com"), password_hash="hash")
    model = user_to_model(user)
    assert model.email == "alice@example.com"  # VO -> plain column

    back = user_to_domain(model)
    assert isinstance(back.email, Email)  # column -> VO rebuilt
    assert back.email.value == "alice@example.com"
    assert back.id == user.id
    assert back.password_hash == "hash"
    assert back.is_active == user.is_active
    assert back.last_login_at == user.last_login_at
    assert back.created_at == user.created_at


def test_user_to_domain_preserves_flags() -> None:
    model = UserModel(
        id=uuid4(),
        email="x@y.com",
        password_hash="h",
        is_active=False,
        last_login_at=datetime.now(UTC),
        created_at=datetime.now(UTC),
    )
    entity = user_to_domain(model)
    assert entity.is_active is False
    assert entity.last_login_at == model.last_login_at


def test_workspace_round_trip() -> None:
    workspace = Workspace(name="Acme", owner_id=uuid4())
    back = workspace_to_domain(workspace_to_model(workspace))
    assert back.id == workspace.id
    assert back.name == "Acme"
    assert back.owner_id == workspace.owner_id
    assert back.created_at == workspace.created_at


def test_api_key_round_trip_preserves_all_fields() -> None:
    key = ApiKey(
        workspace_id=uuid4(),
        key_hash="deadbeef",
        name="ci",
        last_used_at=datetime.now(UTC),
        expires_at=datetime.now(UTC),
    )
    model = api_key_to_model(key)
    assert model.key_hash == "deadbeef"

    back = api_key_to_domain(model)
    assert back.id == key.id
    assert back.workspace_id == key.workspace_id
    assert back.key_hash == "deadbeef"
    assert back.name == "ci"
    assert back.is_active == key.is_active
    assert back.last_used_at == key.last_used_at
    assert back.expires_at == key.expires_at
    assert back.created_at == key.created_at


def _endpoint() -> Endpoint:
    return Endpoint(
        workspace_id=uuid4(),
        url=EndpointURL("https://receiver.example.com/hooks"),
        secret="whsec_x",
        event_types=[EventType("order.created"), EventType("invoice.paid")],
        failure_count=2,
    )


def test_endpoint_round_trip_normalizes_and_rebuilds_event_types() -> None:
    endpoint = _endpoint()

    model = endpoint_to_model(endpoint)
    assert model.url == "https://receiver.example.com/hooks"  # VO -> plain column
    assert not hasattr(model, "event_types")  # normalized away, not a column

    subs = endpoint_subscription_models(endpoint)  # list -> rows
    assert [(s.endpoint_id, s.event_type) for s in subs] == [
        (endpoint.id, "order.created"),
        (endpoint.id, "invoice.paid"),
    ]

    back = endpoint_to_domain(model, [s.event_type for s in subs])  # rows -> list
    assert isinstance(back.url, EndpointURL)
    assert [et.value for et in back.event_types] == ["order.created", "invoice.paid"]
    assert back.id == endpoint.id
    assert back.workspace_id == endpoint.workspace_id
    assert back.secret == "whsec_x"
    assert back.failure_count == 2
    assert back.max_failure_count == endpoint.max_failure_count
    assert back.is_active == endpoint.is_active
    assert back.created_at == endpoint.created_at


def test_webhook_message_round_trip_preserves_payload_and_key() -> None:
    message = WebhookMessage(
        workspace_id=uuid4(),
        event_type=EventType("order.created"),
        payload={"order_id": 42, "nested": {"a": [1, 2]}},
        idempotency_key="key-1",
    )
    model = webhook_message_to_model(message)
    assert model.event_type == "order.created"  # VO -> plain column

    back = webhook_message_to_domain(model)
    assert isinstance(back.event_type, EventType)
    assert back.payload == {"order_id": 42, "nested": {"a": [1, 2]}}
    assert back.idempotency_key == "key-1"
    assert back.id == message.id
    assert back.created_at == message.created_at


def test_message_delivery_round_trip_maps_status_enum_to_string() -> None:
    delivery = MessageDelivery(
        webhook_message_id=uuid4(),
        endpoint_id=uuid4(),
        status=DeliveryStatus.DEAD_LETTER,
        attempt_count=5,
        completed_at=datetime.now(UTC),
        last_http_status=503,
        last_latency_ms=40,
    )
    model = message_delivery_to_model(delivery)
    assert model.status == "dead_letter"  # StrEnum -> plain string column

    back = message_delivery_to_domain(model)
    assert back.status is DeliveryStatus.DEAD_LETTER  # string -> StrEnum
    assert back.id == delivery.id
    assert back.attempt_count == 5
    assert back.next_retry_at is None
    assert back.completed_at == delivery.completed_at
    assert back.last_http_status == 503
    assert back.last_latency_ms == 40


def test_delivery_attempt_round_trip() -> None:
    attempt = DeliveryAttempt(
        message_delivery_id=uuid4(),
        attempt_number=3,
        status=DeliveryStatus.FAILED,
        http_status_code=500,
        response_body="boom",
        latency_ms=25,
    )
    back = delivery_attempt_to_domain(delivery_attempt_to_model(attempt))
    assert back.id == attempt.id
    assert back.message_delivery_id == attempt.message_delivery_id
    assert back.attempt_number == 3
    assert back.status is DeliveryStatus.FAILED
    assert back.http_status_code == 500
    assert back.response_body == "boom"
    assert back.latency_ms == 25
    assert back.attempted_at == attempt.attempted_at


def test_workspace_member_round_trip_maps_role_enum_to_string() -> None:
    member = WorkspaceMember(workspace_id=uuid4(), user_id=uuid4(), role=Role.ADMIN)
    model = workspace_member_to_model(member)
    assert model.role == "admin"  # StrEnum -> plain string column
    assert not hasattr(model, "id")  # composite natural key — no surrogate id

    back = workspace_member_to_domain(model)
    assert back.role is Role.ADMIN  # string -> StrEnum
    assert back.workspace_id == member.workspace_id
    assert back.user_id == member.user_id
    assert back.created_at == member.created_at


def test_invitation_round_trip_flattens_email_and_role() -> None:
    inv = Invitation(
        workspace_id=uuid4(),
        email=Email("invitee@example.com"),
        role=Role.MEMBER,
        token_hash="deadbeef",
        expires_at=datetime.now(UTC) + timedelta(hours=72),
    )
    model = invitation_to_model(inv)
    assert model.email == "invitee@example.com"  # VO -> plain column
    assert model.role == "member"

    back = invitation_to_domain(model)
    assert isinstance(back.email, Email)  # column -> VO rebuilt
    assert back.email.value == "invitee@example.com"
    assert back.role is Role.MEMBER
    assert back.token_hash == "deadbeef"
    assert back.expires_at == inv.expires_at
    assert back.id == inv.id
    assert back.created_at == inv.created_at


def test_audit_log_round_trip_passes_through_metadata_and_inet() -> None:
    resource = uuid4()
    log = AuditLog(
        workspace_id=uuid4(),
        actor_user_id=uuid4(),
        action="endpoint.deleted",
        resource_type="endpoint",
        resource_id=resource,
        metadata={"url": "https://x", "n": 3},
        ip_address="203.0.113.7",
    )
    model = audit_log_to_model(log)
    # `metadata` is reserved on the Declarative Base, so the attribute is `metadata_`.
    assert model.metadata_ == {"url": "https://x", "n": 3}
    assert model.ip_address == "203.0.113.7"

    back = audit_log_to_domain(model)
    assert back.metadata == {"url": "https://x", "n": 3}  # jsonb passthrough
    assert back.ip_address == "203.0.113.7"  # inet as plain str
    assert back.resource_id == resource
    assert back.action == "endpoint.deleted"
    assert back.resource_type == "endpoint"
    assert back.id == log.id
    assert back.created_at == log.created_at


def test_audit_log_round_trip_handles_null_resource_and_ip() -> None:
    log = AuditLog(
        workspace_id=uuid4(),
        actor_user_id=uuid4(),
        action="workspace.updated",
        resource_type="workspace",
    )
    back = audit_log_to_domain(audit_log_to_model(log))
    assert back.resource_id is None
    assert back.ip_address is None
    assert back.metadata == {}
