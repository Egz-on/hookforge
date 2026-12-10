# Design

## Context

See proposal.md (Why) for the motivation. Current state, verified against `src/` at `d7b5664`:

- `src/infrastructure/notifications/_smtp.py` holds `send_email_sync(settings: SmtpSettings, to,
  subject, body)`: the CR/LF header guard (raises `ValueError`), message build, `smtplib.SMTP`
  with a 10 s timeout, STARTTLS, login, and the translation of `smtplib.SMTPException | OSError`
  into `EmailDeliveryError` (logging only host, port and the error class).
- Two adapters call it through `asyncio.to_thread`:
  - `SmtpNotificationSender(settings: SmtpSettings)` implements `NotificationSender`
    (`smtp_notification_sender.py`): it rejects non-EMAIL channels and calls
    `domain.services.alert_recipient_policy.ensure_approved_alert_recipient` with
    `settings.approved_alert_recipients` before sending.
  - `SmtpEmailSender(settings: SmtpSettings)` implements `EmailSender`
    (`smtp_email_sender.py`) for invitations.
- Wiring: `_evaluate_alert_rules()` in `src/infrastructure/workers/tasks.py` builds one
  `SmtpNotificationSender(settings.smtp)` per pass; `get_email_sender()` in
  `src/presentation/dependencies/providers.py` returns `SmtpEmailSender(settings.smtp)` per
  request. Integration tests override `get_email_sender` by name
  (`tests/integration/test_phase6_routers.py`).
- `EvaluateAlertRules` catches every exception from the notifier and records a `FAILED`
  notification without starting the cooldown. `EmailDeliveryError` is mapped to `503
  {detail, code}` in `src/presentation/exception_handlers.py`; the request transaction rolls back.
- Settings: `SmtpSettings` (`SMTP_` prefix) in `src/infrastructure/config/settings.py`; root
  `Settings` composes sub-settings with `default_factory`. The API loads `get_settings()` at
  import of `src/presentation/api/main.py`; the worker does **not** load full settings at process
  start (`celery_app.py` reads only Celery/Redis settings) — `_process_delivery`,
  `_scan_pending_retries` and `_evaluate_alert_rules` each call `get_settings()`.
- Each Celery task runs its coroutine with `asyncio.run(...)`, i.e. a fresh event loop per task.
- `httpx>=0.28.1` is already a runtime dependency (webhook delivery). Sentry is initialised with
  `include_local_variables=False` and `send_default_pii=False`
  (`src/infrastructure/observability/sentry.py`).

## Goals / Non-Goals

**Goals:**
- Add a second mail transport (Brevo HTTPS API) behind one infrastructure-internal seam, selected
  once from settings, with the SMTP path behaviourally identical when nothing new is configured.
- Keep every transport-independent guarantee (recipient approval, header guard, client-safe error,
  no disclosure) in one place that both transports pass through.
- Leave the application layer untouched: `application/ports/email_sender.py`,
  `application/ports/notification_sender.py` and `application.exceptions.EmailDeliveryError` do
  not change.

**Non-Goals:**
- Retrying a failed send inside the transport (alerts already retry on the next Beat tick;
  invitations surface `503`).
- Reading Brevo's response body (message id, error code) for any purpose.
- Fixing the pre-existing secret echo in `SmtpSettings.reject_cleartext_auth` errors (see Risks);
  it is reported as a follow-up, not changed here.

## Decisions

### D1. Settings: new `EmailSettings` (prefix `EMAIL_`)
`EmailSettings(BaseSettings)` in `src/infrastructure/config/settings.py`, same `model_config` shape
as its siblings plus `hide_input_in_errors=True`:
- `transport: Literal["smtp", "brevo_api"] = "smtp"`
- `brevo_api_key: SecretStr = SecretStr("")`
- `@model_validator(mode="after")`: when `transport == "brevo_api"` and the key is blank after
  `strip()`, raise `ValueError("EMAIL_BREVO_API_KEY is required when EMAIL_TRANSPORT=brevo_api")`.

Root `Settings` gains `email: EmailSettings = Field(default_factory=EmailSettings)` and a second
after-validator, `require_brevo_sender_address`: when `email.transport == "brevo_api"`,
`SMTP_FROM_ADDR` must parse (D4) to an address, else
`ValueError("SMTP_FROM_ADDR must contain an email address when EMAIL_TRANSPORT=brevo_api")`. The
check lives on the root because it is the only model that sees both prefixes; root `Settings`
also gets `hide_input_in_errors=True` so that error cannot echo other settings' secrets. Verified
with the project's pydantic-settings 2.x: an after-validator error prints its raw input, and for
the root model that input includes every variable read from the `.env` file, other prefixes'
secrets included, unless the flag is set. The flag also covers the existing root validator
`restrict_accelerated_retries`; it changes only error text, never which values are accepted.

*Alternatives:* `SMTP_TRANSPORT`/`SMTP_BREVO_API_KEY` (proposal decision 2b — reads as a
contradiction); validating the sender lazily in the transport (a misconfiguration would surface
per request as a `500`, or per alert as a silent `failed`, instead of at load).

### D2. An infrastructure-internal transport seam
New `src/infrastructure/notifications/mail_transport.py`:
- `class MailTransport(ABC)`: `async def send(self, to: str, subject: str, body: str) -> None`.
  Contract: raises `EmailDeliveryError` (chaining the cause) on any transport failure, nothing
  transport-specific; never logs recipient, body or credentials.
- `def reject_header_line_breaks(to: str, subject: str) -> None`: raises
  `ValueError("email header field contains a line break")` — the same message the existing guard
  and test use.

It is not an application port: no use case needs to choose a transport, and the existing ports
already describe what the application relies on. Keeping it in infrastructure means the hexagonal
boundary does not move.

*Alternative:* a new `application/ports/mail_transport.py`. Rejected — it would expose a
transport choice to the application layer for no use case that needs it.

### D3. SMTP transport wraps today's helper
New `src/infrastructure/notifications/smtp_transport.py`: `SmtpMailTransport(settings:
SmtpSettings)`, whose `send` is `await asyncio.to_thread(send_email_sync, settings, to, subject,
body)`. `_smtp.py` is unchanged and keeps its own CR/LF guard (defence in depth for any direct
caller). The SMTP path is therefore the same code, called the same way, as today.

### D4. Brevo transport
New `src/infrastructure/notifications/brevo_transport.py`: `BrevoApiMailTransport(api_key:
SecretStr, from_addr: str, *, http_transport: httpx.AsyncBaseTransport | None = None)`.
- `BREVO_SEND_URL = "https://api.brevo.com/v3/smtp/email"` — a module constant, never a setting
  (proposal decision 3: no operator-controlled outbound URL).
- Sender: `parse_sender_address(from_addr) -> tuple[str, str] | None` in a stdlib-only module
  `src/infrastructure/notifications/sender_address.py`, built on `email.utils.parseaddr`; returns
  `(name, address)` only when the address has exactly one `@` with non-empty local and domain
  parts and contains no CR/LF. Settings (D1) and the transport use the same function. `sender` is
  `{"email": address}` plus `"name": name` only when the name is non-empty.
- Request, per send: `async with httpx.AsyncClient(timeout=httpx.Timeout(10.0),
  follow_redirects=False, verify=True, trust_env=False, transport=http_transport) as client:
  await client.post(BREVO_SEND_URL, headers=..., json=payload)` with headers `api-key` (the key,
  unwrapped only here), `accept: application/json`, and payload
  `{"sender": ..., "to": [{"email": to}], "subject": subject, "textContent": body}` — no other
  keys.
- Outcome: `200 <= status < 300` is success. Any other status raises `EmailDeliveryError` chained
  from a small internal `BrevoStatusError(status_code)` that carries only the status code (not
  `httpx.HTTPStatusError`, which holds the request and its `api-key` header). `httpx.HTTPError`
  (connect, DNS, TLS, timeouts, protocol) raises `EmailDeliveryError` chained from the httpx error.
- Logging, mirroring `_smtp.py`: one `warning` with the provider host, the status code or the
  error class — never the response text, recipient, body or key.
- A client per send rather than a shared one: each Celery task runs in a fresh event loop
  (`asyncio.run`), so a client bound to one loop cannot be reused, and email volume is tiny.
  `http_transport` exists only so tests inject `httpx.MockTransport`.
- `trust_env=False`: an ambient proxy or CA override from the environment cannot redirect the
  request or swap trust roots, matching the webhook delivery client.
- The SSRF guard (`WebhookUrlGuard`) is not applied: it exists for tenant-controlled URLs, and
  this destination is a compile-time constant.

*Alternatives:* the official Brevo Python SDK (new dependency, broader surface, no benefit for one
POST); a shared long-lived `AsyncClient` (breaks across event loops in the worker); following
redirects (contradicts the fixed-endpoint rule).

### D5. Transport-neutral adapters (rename)
The adapters no longer depend on SMTP, so their names change to describe what they are:
- `EmailNotificationSender(transport: MailTransport, approved_alert_recipients:
  Collection[str])` in `src/infrastructure/notifications/email_notification_sender.py` —
  implements `NotificationSender`: rejects non-EMAIL channels (`InvalidAlertChannelError`), calls
  `ensure_approved_alert_recipient`, then `reject_header_line_breaks`, then `transport.send`.
- `TransactionalEmailSender(transport: MailTransport)` in
  `src/infrastructure/notifications/transactional_email_sender.py` — implements `EmailSender`:
  `reject_header_line_breaks`, then `transport.send`.

Both checks run in the adapter, before any transport is touched, so they hold for every present
and future transport.

The existing modules `smtp_notification_sender.py` and `smtp_email_sender.py` keep
`SmtpNotificationSender(settings)` and `SmtpEmailSender(settings)` as thin subclasses that bind
`SmtpMailTransport(settings)` (and `settings.approved_alert_recipients`). Production wiring stops
using them; they remain so the three existing SMTP test files run unmodified, which is the
strongest evidence that the SMTP path did not change.

*Alternative:* delete the old modules and update the imports in the three test files. Cleaner, but
the regression proof then rests on edited tests; the shims can be removed in a later tidy-up.

### D6. One factory, two call sites
New `src/infrastructure/notifications/mail_transport_factory.py`:
`build_mail_transport(settings: Settings) -> MailTransport` returns `SmtpMailTransport(
settings.smtp)` for `smtp` and `BrevoApiMailTransport(settings.email.brevo_api_key,
settings.smtp.from_addr)` for `brevo_api`.
- `tasks.py::_evaluate_alert_rules`: `notifier = EmailNotificationSender(
  build_mail_transport(settings), settings.smtp.approved_alert_recipients)`.
- `providers.py::get_email_sender`: keeps its name and signature (integration tests override it)
  and returns `TransactionalEmailSender(build_mail_transport(settings))`.

Per proposal decision 1 (option a, chosen by the Product Owner on 2026-11-18), one
`EMAIL_TRANSPORT` per process governs both email kinds.

## Security

- **Secret handling:** `EMAIL_BREVO_API_KEY` is a `SecretStr`, masked in `repr`; unwrapped only
  when the request headers are built. `hide_input_in_errors=True` on `EmailSettings` and root
  `Settings` so a validation error cannot print raw input. Sentry already sends no frame locals.
  The exception chained to `EmailDeliveryError` never carries the request (D4).
- **No disclosure:** logs carry provider host, status code and error class only; the client-facing
  message stays the fixed `EmailDeliveryError` text; Brevo's response body is never read into a
  log or response.
- **Outbound target:** fixed HTTPS constant, TLS verification on, no redirects, no environment
  proxies, 10 s timeouts. Nothing an operator or tenant supplies changes the destination.
- **Open-relay protection unchanged:** the approved-recipient check and the CR/LF guard run in the
  adapters for every transport; Brevo receives exactly one recipient and no cc/bcc.
- **Tenancy/auth:** untouched; no query, route or permission changes.

## Data and migrations

None. No schema, Alembic revision, OpenAPI, frontend type or SDK change.

## Rollout and rollback

1. Merge with defaults: every process keeps `EMAIL_TRANSPORT=smtp` behaviour.
2. Gate G-PROD (separate, PO-instructed): create a Brevo API key, disable Brevo's authorised-IP
   restriction for it (Railway egress IPs are not fixed), confirm the `SMTP_FROM_ADDR` sender is
   verified in Brevo, then on the Railway worker set `EMAIL_BREVO_API_KEY` **before**
   `EMAIL_TRANSPORT=brevo_api` (and on the API too, per decision 1; the API can stay on SMTP until then).
3. Verify by triggering a test alert to an approved recipient and checking it is recorded `sent`.

Rollback: unset `EMAIL_TRANSPORT` (or set `smtp`) and restart; behaviour returns to SMTP with no
data change. Code rollback is a plain revert — nothing persisted depends on the transport.

## Test plan

All unit tests use fakes: `httpx.MockTransport` for Brevo (no network), the existing `smtplib.SMTP`
fakes for SMTP, `FakeNotificationSender`-style fakes in `tests/unit/conftest.py` for use cases.

| Spec scenario | Test (file) |
|---|---|
| Default transport is SMTP; Brevo transport carries both email kinds; API key is ignored by the SMTP transport | factory selection tests (`tests/unit/test_mail_transport_factory.py`) |
| Unknown transport value is rejected; Brevo transport without an API key; API key is masked; Unusable sender address | `tests/unit/test_settings.py` (`TestEmailSettings`) — also asserts the error text holds no secret |
| Bare sender / display-name sender; Alert notification over Brevo; Invitation link body verbatim; Endpoint is not configurable | `tests/unit/test_brevo_transport.py` (request captured by `MockTransport`) |
| Brevo accepts the message; non-2xx status; Redirect is not followed; Invalid TLS certificate; does not answer in time; host unreachable; DNS failure; rejects the API key; rate limit | `tests/unit/test_brevo_transport.py` (parametrised statuses and httpx errors; client config asserted: `follow_redirects=False`, `verify=True`, `trust_env=False`, 10 s) |
| Unapproved alert recipient (Brevo and SMTP); approval ignores case; invitations ignore the list; line breaks in recipient/subject | `tests/unit/test_email_adapters.py` (recording `MailTransport` fake: zero calls) + existing `tests/unit/test_smtp_notification_sender.py` |
| SMTP failures are unchanged | existing `tests/unit/test_email_transport_failures.py`, `test_smtp_email_sender.py`, `test_smtp_notification_sender.py`, unmodified |
| Invitation when Brevo is unavailable | `tests/unit/test_email_transport_failures.py` pattern extended in `tests/unit/test_brevo_transport_failures.py` (503 envelope) + `tests/integration/test_phase6_routers.py` (failing `EmailSender` override → `503`, no invitation listed afterwards) |
| Alert when Brevo is unavailable; next evaluation retries | `tests/unit/test_brevo_transport_failures.py` with `EvaluateAlertRules` and the Brevo transport on a `MockTransport` returning `500` |
| Brevo error reply is not logged or returned; Email body is not logged | `tests/unit/test_brevo_transport_failures.py` with `caplog` |

Validation: `task validate:backend` (ruff, mypy, unit tests, OpenAPI drift — expected unchanged),
`task validate:integration`, `task validate:security`, `task spec:validate`.

## Risks / Trade-offs

- [A missing or blank `EMAIL_BREVO_API_KEY` on the worker fails **every** settings-loading task,
  including webhook delivery and the retry scan, not just email] → fail-closed is deliberate
  (same as `AUTH_SECRET_KEY` and the SMTP cleartext rule); rollout sets the key before the
  transport, and the docs call this out.
- [Brevo rejects a `textContent`-only message or an unverified sender] → the send fails as a
  client-safe `EmailDeliveryError` (no data loss); the G-PROD verification step catches it before
  anyone relies on alerts.
- [Brevo's authorised-IP restriction answers `401` from Railway's changing egress IPs] → rollout
  step 2 disables it for this key; the failure is logged as status `401` without leaking the key.
- [A client per send costs a TLS handshake each time] → acceptable for alert/invitation volume;
  revisit only if email volume grows.
- [Shim classes `SmtpEmailSender`/`SmtpNotificationSender` linger as test-only entry points] →
  documented in their docstrings; removal is a small later tidy-up.
- [Pre-existing: `SmtpSettings.reject_cleartext_auth` errors print the raw `SMTP_PASSWORD`
  because `SmtpSettings` lacks `hide_input_in_errors=True`] → out of scope here; reported to the
  PO as a follow-up.
