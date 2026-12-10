"""Composition root — wire adapters, repositories, and use cases via FastAPI DI.

Each provider builds one collaborator from its dependencies. Use-case providers
sit at the top of the chain; routers depend only on those.
"""

from __future__ import annotations

import redis.asyncio as redis
from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from application.ports.email_sender import EmailSender
from application.ports.host_resolver import HostResolver
from application.ports.password_hasher import PasswordHasher
from application.ports.rate_limiter import RateLimiter
from application.ports.refresh_token_store import RefreshTokenStore
from application.ports.task_queue import TaskQueue
from application.ports.token_service import TokenService
from application.services.record_audit import RecordAudit
from application.services.webhook_url_guard import WebhookUrlGuard
from application.use_cases.alert_rule_use_cases import AlertRuleUseCases
from application.use_cases.analytics_use_cases import AnalyticsUseCases
from application.use_cases.api_key_use_cases import ApiKeyUseCases
from application.use_cases.audit_log_use_cases import AuditLogUseCases
from application.use_cases.auth_use_cases import AuthUseCases
from application.use_cases.dispatch_event import DispatchEvent
from application.use_cases.endpoint_use_cases import EndpointUseCases
from application.use_cases.invitation_use_cases import InvitationUseCases
from application.use_cases.list_deliveries import ListDeliveries
from application.use_cases.replay_delivery import ReplayDelivery
from application.use_cases.workspace_member_use_cases import WorkspaceMemberUseCases
from application.use_cases.workspace_use_cases import WorkspaceUseCases
from domain.repositories.alert_notification_repository import (
    AlertNotificationRepository,
)
from domain.repositories.alert_rule_repository import AlertRuleRepository
from domain.repositories.api_key_repository import ApiKeyRepository
from domain.repositories.audit_log_repository import AuditLogRepository
from domain.repositories.invitation_repository import InvitationRepository
from domain.repositories.delivery_attempt_repository import DeliveryAttemptRepository
from domain.repositories.delivery_stats_repository import DeliveryStatsRepository
from domain.repositories.endpoint_repository import EndpointRepository
from domain.repositories.message_delivery_repository import MessageDeliveryRepository
from domain.repositories.replay_job_repository import ReplayJobRepository
from domain.repositories.user_repository import UserRepository
from domain.repositories.webhook_message_repository import WebhookMessageRepository
from domain.repositories.workspace_member_repository import WorkspaceMemberRepository
from domain.repositories.workspace_repository import WorkspaceRepository
from domain.services.api_key_generator import ApiKeyGenerator
from domain.services.invitation_token_generator import InvitationTokenGenerator
from infrastructure.cache.redis_rate_limiter import RedisRateLimiter
from infrastructure.cache.redis_refresh_token_store import RedisRefreshTokenStore
from infrastructure.config.settings import Settings, get_settings
from infrastructure.http.dns_host_resolver import DnsHostResolver
from infrastructure.database.repositories.sqlalchemy_alert_notification_repository import (
    SqlAlchemyAlertNotificationRepository,
)
from infrastructure.database.repositories.sqlalchemy_alert_rule_repository import (
    SqlAlchemyAlertRuleRepository,
)
from infrastructure.database.repositories.sqlalchemy_api_key_repository import (
    SqlAlchemyApiKeyRepository,
)
from infrastructure.database.repositories.sqlalchemy_audit_log_repository import (
    SqlAlchemyAuditLogRepository,
)
from infrastructure.database.repositories.sqlalchemy_invitation_repository import (
    SqlAlchemyInvitationRepository,
)
from infrastructure.database.repositories.sqlalchemy_delivery_attempt_repository import (
    SqlAlchemyDeliveryAttemptRepository,
)
from infrastructure.database.repositories.sqlalchemy_delivery_stats_repository import (
    SqlAlchemyDeliveryStatsRepository,
)
from infrastructure.database.repositories.sqlalchemy_endpoint_repository import (
    SqlAlchemyEndpointRepository,
)
from infrastructure.database.repositories.sqlalchemy_replay_job_repository import (
    SqlAlchemyReplayJobRepository,
)
from infrastructure.database.repositories.sqlalchemy_message_delivery_repository import (
    SqlAlchemyMessageDeliveryRepository,
)
from infrastructure.database.repositories.sqlalchemy_user_repository import (
    SqlAlchemyUserRepository,
)
from infrastructure.database.repositories.sqlalchemy_webhook_message_repository import (
    SqlAlchemyWebhookMessageRepository,
)
from infrastructure.database.repositories.sqlalchemy_workspace_member_repository import (
    SqlAlchemyWorkspaceMemberRepository,
)
from infrastructure.database.repositories.sqlalchemy_workspace_repository import (
    SqlAlchemyWorkspaceRepository,
)
from infrastructure.notifications.mail_transport_factory import build_mail_transport
from infrastructure.notifications.transactional_email_sender import (
    TransactionalEmailSender,
)
from infrastructure.security.bcrypt_password_hasher import BcryptPasswordHasher
from infrastructure.security.jwt_token_service import JwtTokenService
from infrastructure.workers.celery_task_queue import CeleryTaskQueue
from presentation.dependencies.db import get_db_session
from presentation.dependencies.redis import get_redis

# --- Stateless / config-derived adapters -----------------------------------


def get_password_hasher(
    settings: Settings = Depends(get_settings),
) -> PasswordHasher:
    return BcryptPasswordHasher(rounds=settings.auth.bcrypt_rounds)


def get_token_service(settings: Settings = Depends(get_settings)) -> TokenService:
    return JwtTokenService(
        secret=settings.auth.secret_key.get_secret_value(),
        algorithm=settings.auth.algorithm,
        access_ttl=settings.auth.access_token_ttl,
        refresh_ttl=settings.auth.refresh_token_ttl,
    )


def get_api_key_generator() -> ApiKeyGenerator:
    return ApiKeyGenerator()


# --- Repositories (session-scoped) -----------------------------------------


def get_user_repository(
    session: AsyncSession = Depends(get_db_session),
) -> UserRepository:
    return SqlAlchemyUserRepository(session)


def get_workspace_repository(
    session: AsyncSession = Depends(get_db_session),
) -> WorkspaceRepository:
    return SqlAlchemyWorkspaceRepository(session)


def get_workspace_member_repository(
    session: AsyncSession = Depends(get_db_session),
) -> WorkspaceMemberRepository:
    return SqlAlchemyWorkspaceMemberRepository(session)


def get_api_key_repository(
    session: AsyncSession = Depends(get_db_session),
) -> ApiKeyRepository:
    return SqlAlchemyApiKeyRepository(session)


def get_endpoint_repository(
    session: AsyncSession = Depends(get_db_session),
) -> EndpointRepository:
    return SqlAlchemyEndpointRepository(session)


def get_webhook_message_repository(
    session: AsyncSession = Depends(get_db_session),
) -> WebhookMessageRepository:
    return SqlAlchemyWebhookMessageRepository(session)


def get_message_delivery_repository(
    session: AsyncSession = Depends(get_db_session),
) -> MessageDeliveryRepository:
    return SqlAlchemyMessageDeliveryRepository(session)


# --- Broker-backed ports ----------------------------------------------------


def get_task_queue() -> TaskQueue:
    # Stateless adapter — the Celery app is a module-level singleton; the broker
    # connection is opened lazily on the first enqueue.
    return CeleryTaskQueue()


# --- Redis-backed ports -----------------------------------------------------


def get_refresh_token_store(
    client: redis.Redis = Depends(get_redis),
) -> RefreshTokenStore:
    return RedisRefreshTokenStore(client)


def get_rate_limiter(client: redis.Redis = Depends(get_redis)) -> RateLimiter:
    return RedisRateLimiter(client)


# --- Use cases (what routers depend on) ------------------------------------


def get_auth_use_cases(
    users: UserRepository = Depends(get_user_repository),
    workspaces: WorkspaceRepository = Depends(get_workspace_repository),
    members: WorkspaceMemberRepository = Depends(get_workspace_member_repository),
    password_hasher: PasswordHasher = Depends(get_password_hasher),
    tokens: TokenService = Depends(get_token_service),
    refresh_store: RefreshTokenStore = Depends(get_refresh_token_store),
) -> AuthUseCases:
    return AuthUseCases(
        users, workspaces, members, password_hasher, tokens, refresh_store
    )


def get_api_key_use_cases(
    api_keys: ApiKeyRepository = Depends(get_api_key_repository),
    generator: ApiKeyGenerator = Depends(get_api_key_generator),
    workspaces: WorkspaceRepository = Depends(get_workspace_repository),
    members: WorkspaceMemberRepository = Depends(get_workspace_member_repository),
) -> ApiKeyUseCases:
    return ApiKeyUseCases(api_keys, generator, workspaces, members)


def get_host_resolver() -> HostResolver:
    return DnsHostResolver()


def get_webhook_url_guard(
    resolver: HostResolver = Depends(get_host_resolver),
    settings: Settings = Depends(get_settings),
) -> WebhookUrlGuard:
    return WebhookUrlGuard(
        resolver, allow_private_targets=settings.http.allow_private_targets
    )


def get_endpoint_use_cases(
    endpoints: EndpointRepository = Depends(get_endpoint_repository),
    url_guard: WebhookUrlGuard = Depends(get_webhook_url_guard),
    workspaces: WorkspaceRepository = Depends(get_workspace_repository),
) -> EndpointUseCases:
    return EndpointUseCases(endpoints, url_guard, workspaces)


def get_dispatch_event(
    messages: WebhookMessageRepository = Depends(get_webhook_message_repository),
    endpoints: EndpointRepository = Depends(get_endpoint_repository),
    deliveries: MessageDeliveryRepository = Depends(get_message_delivery_repository),
    task_queue: TaskQueue = Depends(get_task_queue),
) -> DispatchEvent:
    return DispatchEvent(messages, endpoints, deliveries, task_queue)


# --- Phase 4 repositories ---------------------------------------------------


def get_alert_rule_repository(
    session: AsyncSession = Depends(get_db_session),
) -> AlertRuleRepository:
    return SqlAlchemyAlertRuleRepository(session)


def get_alert_notification_repository(
    session: AsyncSession = Depends(get_db_session),
) -> AlertNotificationRepository:
    return SqlAlchemyAlertNotificationRepository(session)


def get_replay_job_repository(
    session: AsyncSession = Depends(get_db_session),
) -> ReplayJobRepository:
    return SqlAlchemyReplayJobRepository(session)


def get_delivery_stats_repository(
    session: AsyncSession = Depends(get_db_session),
) -> DeliveryStatsRepository:
    return SqlAlchemyDeliveryStatsRepository(session)


def get_delivery_attempt_repository(
    session: AsyncSession = Depends(get_db_session),
) -> DeliveryAttemptRepository:
    return SqlAlchemyDeliveryAttemptRepository(session)


# --- Phase 4 use cases ------------------------------------------------------


def get_alert_rule_use_cases(
    rules: AlertRuleRepository = Depends(get_alert_rule_repository),
    notifications: AlertNotificationRepository = Depends(
        get_alert_notification_repository
    ),
    endpoints: EndpointRepository = Depends(get_endpoint_repository),
    workspaces: WorkspaceRepository = Depends(get_workspace_repository),
    settings: Settings = Depends(get_settings),
) -> AlertRuleUseCases:
    return AlertRuleUseCases(
        rules,
        notifications,
        endpoints,
        workspaces,
        approved_recipients=settings.smtp.approved_alert_recipients,
    )


def get_analytics_use_cases(
    stats: DeliveryStatsRepository = Depends(get_delivery_stats_repository),
    deliveries: MessageDeliveryRepository = Depends(get_message_delivery_repository),
    endpoints: EndpointRepository = Depends(get_endpoint_repository),
) -> AnalyticsUseCases:
    return AnalyticsUseCases(stats, deliveries, endpoints)


def get_list_deliveries(
    deliveries: MessageDeliveryRepository = Depends(get_message_delivery_repository),
    messages: WebhookMessageRepository = Depends(get_webhook_message_repository),
    attempts: DeliveryAttemptRepository = Depends(get_delivery_attempt_repository),
) -> ListDeliveries:
    return ListDeliveries(deliveries, messages, attempts)


def get_replay_delivery(
    deliveries: MessageDeliveryRepository = Depends(get_message_delivery_repository),
    messages: WebhookMessageRepository = Depends(get_webhook_message_repository),
    replays: ReplayJobRepository = Depends(get_replay_job_repository),
    task_queue: TaskQueue = Depends(get_task_queue),
) -> ReplayDelivery:
    return ReplayDelivery(deliveries, messages, replays, task_queue)


# --- Phase 6 repositories / services ----------------------------------------


def get_invitation_repository(
    session: AsyncSession = Depends(get_db_session),
) -> InvitationRepository:
    return SqlAlchemyInvitationRepository(session)


def get_audit_log_repository(
    session: AsyncSession = Depends(get_db_session),
) -> AuditLogRepository:
    return SqlAlchemyAuditLogRepository(session)


def get_record_audit(
    audit_logs: AuditLogRepository = Depends(get_audit_log_repository),
) -> RecordAudit:
    return RecordAudit(audit_logs)


def get_email_sender(settings: Settings = Depends(get_settings)) -> EmailSender:
    # Transport chosen by EMAIL_TRANSPORT (smtp or brevo_api), like the alert notifier.
    return TransactionalEmailSender(build_mail_transport(settings))


def get_invitation_token_generator() -> InvitationTokenGenerator:
    return InvitationTokenGenerator()


# --- Phase 6 use cases ------------------------------------------------------


def get_workspace_member_use_cases(
    members: WorkspaceMemberRepository = Depends(get_workspace_member_repository),
    workspaces: WorkspaceRepository = Depends(get_workspace_repository),
    users: UserRepository = Depends(get_user_repository),
    invitations: InvitationRepository = Depends(get_invitation_repository),
    record_audit: RecordAudit = Depends(get_record_audit),
    api_keys: ApiKeyRepository = Depends(get_api_key_repository),
) -> WorkspaceMemberUseCases:
    return WorkspaceMemberUseCases(
        members, workspaces, users, invitations, record_audit, api_keys
    )


def get_invitation_use_cases(
    invitations: InvitationRepository = Depends(get_invitation_repository),
    members: WorkspaceMemberRepository = Depends(get_workspace_member_repository),
    users: UserRepository = Depends(get_user_repository),
    token_generator: InvitationTokenGenerator = Depends(get_invitation_token_generator),
    email_sender: EmailSender = Depends(get_email_sender),
    password_hasher: PasswordHasher = Depends(get_password_hasher),
    record_audit: RecordAudit = Depends(get_record_audit),
    settings: Settings = Depends(get_settings),
) -> InvitationUseCases:
    return InvitationUseCases(
        invitations,
        members,
        users,
        token_generator,
        email_sender,
        password_hasher,
        record_audit,
        public_base_url=settings.app.public_base_url,
    )


def get_audit_log_use_cases(
    audit_logs: AuditLogRepository = Depends(get_audit_log_repository),
) -> AuditLogUseCases:
    return AuditLogUseCases(audit_logs)


def get_workspace_use_cases(
    users: UserRepository = Depends(get_user_repository),
    workspaces: WorkspaceRepository = Depends(get_workspace_repository),
    members: WorkspaceMemberRepository = Depends(get_workspace_member_repository),
    record_audit: RecordAudit = Depends(get_record_audit),
) -> WorkspaceUseCases:
    return WorkspaceUseCases(users, workspaces, members, record_audit)
