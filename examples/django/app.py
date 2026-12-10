"""Hookforge + Django — send an event and receive-and-verify a webhook.

A self-contained single-file Django app (no project scaffolding needed).

Run:
    pip install -r requirements.txt
    export HOOKFORGE_API_KEY=hf_live_...
    export HOOKFORGE_BASE_URL=http://localhost:8000
    export HOOKFORGE_ENDPOINT_SECRET=whsec_...
    python app.py runserver 3000
"""

from __future__ import annotations

import os
import sys

from django.conf import settings
from django.core.management import execute_from_command_line
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.urls import path

from hookforge import Hookforge, SignatureVerificationError, Webhook

# Configure Django before anything touches settings. No CSRF middleware, so the webhook
# receiver (a server-to-server POST) isn't blocked and needs no @csrf_exempt.
settings.configure(
    DEBUG=True,
    ALLOWED_HOSTS=["*"],
    ROOT_URLCONF=__name__,
    SECRET_KEY="dev-only-not-a-real-secret",
    MIDDLEWARE=[],
)

hf = Hookforge(
    api_key=os.environ["HOOKFORGE_API_KEY"],
    base_url=os.environ.get("HOOKFORGE_BASE_URL", "http://localhost:8000"),
)
ENDPOINT_SECRET = os.environ["HOOKFORGE_ENDPOINT_SECRET"]


def send(request: HttpRequest) -> JsonResponse:
    """Fan an event out to your registered endpoints."""
    result = hf.events.send(
        "order.created",
        {"order_id": 456, "amount": 99.99},
        idempotency_key="ord-456-v1",
    )
    return JsonResponse(
        {
            "message_id": result.message_id,
            "delivery_ids": result.delivery_ids,
            "duplicate": result.duplicate,
        }
    )


def receive(request: HttpRequest) -> HttpResponse:
    """Receive a webhook and verify its signature against the RAW body."""
    # `request.body` is the raw bytes — read it BEFORE touching request.POST, which
    # would consume/parse the stream.
    raw = request.body
    signature = request.headers.get("X-Hookforge-Signature", "")
    try:
        event = Webhook.verify(raw, signature, ENDPOINT_SECRET)
    except SignatureVerificationError:
        return HttpResponse(status=400)  # forged or replayed — reject

    # `event` is trusted. Delivery is at-least-once, so dedupe before acting.
    print("verified event:", event)
    return HttpResponse(status=200)


urlpatterns = [
    path("send", send),
    path("webhooks/hookforge", receive),
]

if __name__ == "__main__":
    execute_from_command_line(sys.argv)
