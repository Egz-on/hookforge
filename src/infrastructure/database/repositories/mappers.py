"""Domain <-> ORM mappers (Approach A: separate models + explicit translation).

Value objects are unwrapped here: `Email(m.email)` on the way in,
`u.email.value` on the way out.
"""

from __future__ import annotations

from domain.entities.alert_notification import (
    AlertNotification,
    AlertNotificationStatus,
)
from domain.entities.alert_rule import AlertChannel, AlertDestination, AlertRule
from domain.entities.api_key import ApiKey
from domain.entities.audit_log import AuditLog
from domain.entities.delivery_attempt import DeliveryAttempt
from domain.entities.endpoint import Endpoint, EndpointURL, EventType
from domain.entities.invitation import Invitation
from domain.entities.message_delivery import DeliveryStatus, MessageDelivery
from domain.entities.replay_job import ReplayJob
from domain.entities.user import Email, User
from domain.entities.webhook_message import WebhookMessage
from domain.entities.workspace import Workspace
from domain.entities.workspace_member import Role, WorkspaceMember
from infrastructure.database.models import (
    AlertNotificationModel,
    AlertRuleModel,
    ApiKeyModel,
    AuditLogModel,
    DeliveryAttemptModel,
    EndpointModel,
    EndpointSubscriptionModel,
    InvitationModel,
    MessageDeliveryModel,
    ReplayJobModel,
    UserModel,
    WebhookMessageModel,
    WorkspaceMemberModel,
    WorkspaceModel,
)


def user_to_domain(m: UserModel) -> User:
    return User(
        email=Email(m.email),
        password_hash=m.password_hash,
        id=m.id,
        is_active=m.is_active,
        last_login_at=m.last_login_at,
        created_at=m.created_at,
    )


def user_to_model(u: User) -> UserModel:
    return UserModel(
        id=u.id,
        email=u.email.value,
        password_hash=u.password_hash,
        is_active=u.is_active,
        last_login_at=u.last_login_at,
        created_at=u.created_at,
    )


def workspace_to_domain(m: WorkspaceModel) -> Workspace:
    return Workspace(
        name=m.name,
        owner_id=m.owner_id,
        id=m.id,
        created_at=m.created_at,
    )


def workspace_to_model(w: Workspace) -> WorkspaceModel:
    return WorkspaceModel(
        id=w.id,
        name=w.name,
        owner_id=w.owner_id,
        created_at=w.created_at,
    )


def api_key_to_domain(m: ApiKeyModel) -> ApiKey:
    return ApiKey(
        workspace_id=m.workspace_id,
        key_hash=m.key_hash,
        name=m.name,
        id=m.id,
        is_active=m.is_active,
        last_used_at=m.last_used_at,
        expires_at=m.expires_at,
        created_at=m.created_at,
    )


def api_key_to_model(k: ApiKey) -> ApiKeyModel:
    return ApiKeyModel(
        id=k.id,
        workspace_id=k.workspace_id,
        key_hash=k.key_hash,
        name=k.name,
        is_active=k.is_active,
        last_used_at=k.last_used_at,
        expires_at=k.expires_at,
        created_at=k.created_at,
    )


def endpoint_to_domain(m: EndpointModel, event_types: list[str]) -> Endpoint:
    """The aggregate's `event_types` list view is rebuilt from the normalized
    endpoint_subscriptions rows — the repository passes them in."""
    return Endpoint(
        workspace_id=m.workspace_id,
        url=EndpointURL(m.url),
        secret=m.secret,
        event_types=[EventType(v) for v in event_types],
        id=m.id,
        is_active=m.is_active,
        failure_count=m.failure_count,
        max_failure_count=m.max_failure_count,
        created_at=m.created_at,
    )


def endpoint_to_model(e: Endpoint) -> EndpointModel:
    return EndpointModel(
        id=e.id,
        workspace_id=e.workspace_id,
        url=e.url.value,
        secret=e.secret,
        is_active=e.is_active,
        failure_count=e.failure_count,
        max_failure_count=e.max_failure_count,
        created_at=e.created_at,
    )


def endpoint_subscription_models(e: Endpoint) -> list[EndpointSubscriptionModel]:
    """Explode the aggregate's `event_types` list into association rows."""
    return [
        EndpointSubscriptionModel(endpoint_id=e.id, event_type=et.value)
        for et in e.event_types
    ]


def webhook_message_to_domain(m: WebhookMessageModel) -> WebhookMessage:
    return WebhookMessage(
        workspace_id=m.workspace_id,
        event_type=EventType(m.event_type),
        payload=m.payload,
        id=m.id,
        idempotency_key=m.idempotency_key,
        created_at=m.created_at,
    )


def webhook_message_to_model(w: WebhookMessage) -> WebhookMessageModel:
    return WebhookMessageModel(
        id=w.id,
        workspace_id=w.workspace_id,
        event_type=w.event_type.value,
        payload=w.payload,
        idempotency_key=w.idempotency_key,
        created_at=w.created_at,
    )


def message_delivery_to_domain(m: MessageDeliveryModel) -> MessageDelivery:
    return MessageDelivery(
        webhook_message_id=m.webhook_message_id,
        endpoint_id=m.endpoint_id,
        id=m.id,
        status=DeliveryStatus(m.status),  # plain string column -> StrEnum
        attempt_count=m.attempt_count,
        next_retry_at=m.next_retry_at,
        claimed_until=m.claimed_until,
        completed_at=m.completed_at,
        last_http_status=m.last_http_status,
        last_latency_ms=m.last_latency_ms,
    )


def message_delivery_to_model(d: MessageDelivery) -> MessageDeliveryModel:
    return MessageDeliveryModel(
        id=d.id,
        webhook_message_id=d.webhook_message_id,
        endpoint_id=d.endpoint_id,
        status=d.status.value,
        attempt_count=d.attempt_count,
        next_retry_at=d.next_retry_at,
        claimed_until=d.claimed_until,
        completed_at=d.completed_at,
        last_http_status=d.last_http_status,
        last_latency_ms=d.last_latency_ms,
    )


def delivery_attempt_to_domain(m: DeliveryAttemptModel) -> DeliveryAttempt:
    return DeliveryAttempt(
        message_delivery_id=m.message_delivery_id,
        attempt_number=m.attempt_number,
        status=DeliveryStatus(m.status),
        id=m.id,
        http_status_code=m.http_status_code,
        response_body=m.response_body,
        latency_ms=m.latency_ms,
        attempted_at=m.attempted_at,
    )


def delivery_attempt_to_model(a: DeliveryAttempt) -> DeliveryAttemptModel:
    return DeliveryAttemptModel(
        id=a.id,
        message_delivery_id=a.message_delivery_id,
        attempt_number=a.attempt_number,
        status=a.status.value,
        http_status_code=a.http_status_code,
        response_body=(
            a.response_body.replace("\x00", "\ufffd")
            if a.response_body is not None
            else None
        ),
        latency_ms=a.latency_ms,
        attempted_at=a.attempted_at,
    )


def alert_rule_to_domain(m: AlertRuleModel) -> AlertRule:
    channel = AlertChannel(m.channel)  # plain string column -> StrEnum
    return AlertRule(
        workspace_id=m.workspace_id,
        failure_threshold=m.failure_threshold,
        window_minutes=m.window_minutes,
        channel=channel,
        destination=AlertDestination(m.destination, channel),
        endpoint_id=m.endpoint_id,
        id=m.id,
        is_active=m.is_active,
        created_at=m.created_at,
    )


def alert_rule_to_model(r: AlertRule) -> AlertRuleModel:
    return AlertRuleModel(
        id=r.id,
        workspace_id=r.workspace_id,
        endpoint_id=r.endpoint_id,
        failure_threshold=r.failure_threshold,
        window_minutes=r.window_minutes,
        channel=r.channel.value,
        destination=r.destination.value,
        is_active=r.is_active,
        created_at=r.created_at,
    )


def alert_notification_to_domain(m: AlertNotificationModel) -> AlertNotification:
    return AlertNotification(
        alert_rule_id=m.alert_rule_id,
        status=AlertNotificationStatus(m.status),
        id=m.id,
        message_delivery_id=m.message_delivery_id,
        sent_at=m.sent_at,
    )


def alert_notification_to_model(n: AlertNotification) -> AlertNotificationModel:
    return AlertNotificationModel(
        id=n.id,
        alert_rule_id=n.alert_rule_id,
        message_delivery_id=n.message_delivery_id,
        status=n.status.value,
        sent_at=n.sent_at,
    )


def replay_job_to_domain(m: ReplayJobModel) -> ReplayJob:
    return ReplayJob(
        workspace_id=m.workspace_id,
        actor_user_id=m.actor_user_id,
        original_delivery_id=m.original_delivery_id,
        new_delivery_id=m.new_delivery_id,
        id=m.id,
        created_at=m.created_at,
    )


def replay_job_to_model(j: ReplayJob) -> ReplayJobModel:
    return ReplayJobModel(
        id=j.id,
        workspace_id=j.workspace_id,
        actor_user_id=j.actor_user_id,
        original_delivery_id=j.original_delivery_id,
        new_delivery_id=j.new_delivery_id,
        created_at=j.created_at,
    )


def workspace_member_to_domain(m: WorkspaceMemberModel) -> WorkspaceMember:
    return WorkspaceMember(
        workspace_id=m.workspace_id,
        user_id=m.user_id,
        role=Role(m.role),  # plain string column -> StrEnum
        created_at=m.created_at,
    )


def workspace_member_to_model(wm: WorkspaceMember) -> WorkspaceMemberModel:
    return WorkspaceMemberModel(
        workspace_id=wm.workspace_id,
        user_id=wm.user_id,
        role=wm.role.value,
        created_at=wm.created_at,
    )


def invitation_to_domain(m: InvitationModel) -> Invitation:
    return Invitation(
        workspace_id=m.workspace_id,
        email=Email(m.email),  # VO wrapped here
        role=Role(m.role),
        token_hash=m.token_hash,
        expires_at=m.expires_at,
        id=m.id,
        created_at=m.created_at,
    )


def invitation_to_model(inv: Invitation) -> InvitationModel:
    return InvitationModel(
        id=inv.id,
        workspace_id=inv.workspace_id,
        email=inv.email.value,
        role=inv.role.value,
        token_hash=inv.token_hash,
        expires_at=inv.expires_at,
        created_at=inv.created_at,
    )


def audit_log_to_domain(m: AuditLogModel) -> AuditLog:
    return AuditLog(
        workspace_id=m.workspace_id,
        actor_user_id=m.actor_user_id,
        action=m.action,
        resource_type=m.resource_type,
        resource_id=m.resource_id,
        metadata=m.metadata_,  # jsonb passthrough (attr `metadata_`, column `metadata`)
        # asyncpg returns INET as an ipaddress object, not a str — coerce so the
        # domain always sees a plain string (the `str | None` contract).
        ip_address=str(m.ip_address) if m.ip_address is not None else None,
        id=m.id,
        created_at=m.created_at,
    )


def audit_log_to_model(log: AuditLog) -> AuditLogModel:
    return AuditLogModel(
        id=log.id,
        workspace_id=log.workspace_id,
        actor_user_id=log.actor_user_id,
        action=log.action,
        resource_type=log.resource_type,
        resource_id=log.resource_id,
        metadata_=log.metadata,
        ip_address=log.ip_address,
        created_at=log.created_at,
    )
