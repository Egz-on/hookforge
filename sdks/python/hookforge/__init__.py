"""Hookforge — official Python SDK.

    from hookforge import Hookforge

    hf = Hookforge(api_key="hf_live_...", base_url="https://hooks.yourcompany.com")
    result = hf.events.send("order.created", {"order_id": 456, "amount": 99.99})
    # result.message_id, result.delivery_ids, result.duplicate

Verify an inbound webhook:

    from hookforge import Webhook, SignatureVerificationError

    sig = request.headers.get("X-Hookforge-Signature", "")  # absent -> "" (not KeyError)
    event = Webhook.verify(raw_body, sig, secret)
"""

from __future__ import annotations

from hookforge import webhooks
from hookforge._client import AsyncHookforge, Hookforge
from hookforge._version import HOOKFORGE_API_VERSION, __version__
from hookforge.errors import (
    APIError,
    ApiValidationError,
    AuthenticationError,
    AuthenticationRequiredError,
    ConflictError,
    HookforgeError,
    NotFoundError,
    PayloadTooLargeError,
    PermissionDeniedError,
    RateLimitError,
    ServerError,
    SignatureVerificationError,
    TransportError,
)
from hookforge.models import (
    AlertNotification,
    AlertRule,
    AnalyticsOverview,
    ApiKey,
    ApiKeyCreated,
    Delivery,
    DeliveryAttempt,
    Endpoint,
    EndpointAnalytics,
    EndpointCreated,
    EventSendResult,
    RegisterResult,
    ReplayResult,
    TokenPair,
)
from hookforge.webhooks import Webhook

__all__ = [
    "__version__",
    "HOOKFORGE_API_VERSION",
    # clients
    "Hookforge",
    "AsyncHookforge",
    # webhook verification
    "Webhook",
    "webhooks",
    # errors
    "HookforgeError",
    "APIError",
    "AuthenticationError",
    "PermissionDeniedError",
    "NotFoundError",
    "ConflictError",
    "PayloadTooLargeError",
    "ApiValidationError",
    "RateLimitError",
    "ServerError",
    "TransportError",
    "AuthenticationRequiredError",
    "SignatureVerificationError",
    # models
    "EventSendResult",
    "Endpoint",
    "EndpointCreated",
    "ApiKey",
    "ApiKeyCreated",
    "Delivery",
    "DeliveryAttempt",
    "ReplayResult",
    "AnalyticsOverview",
    "EndpointAnalytics",
    "AlertRule",
    "AlertNotification",
    "TokenPair",
    "RegisterResult",
]
