# Tasks

Tasks follow the proposal's decisions, chosen by the Product Owner on 2026-11-18: 1a (both email
kinds follow `EMAIL_TRANSPORT`), 2a (`EMAIL_` setting names), 3a (Brevo only), 4 standalone.
Spec scenarios are cited by name from `specs/email-delivery/spec.md`; design decisions as D1–D6.

## 0. Gates

- [x] 0.1 Product Owner chose all four recommendations on 2026-11-18 ("Accept all four") —
  recorded under "Decisions" in `proposal.md`
- [x] 0.2 Product Owner records Gate S in `proposal.md` — verify
  `task spec:gate -- add-brevo-api-email-transport` reports OPEN before any `src/` edit

## 1. Settings (D1)

- [x] 1.1 Write failing tests in `tests/unit/test_settings.py` (new `TestEmailSettings`) for
  "Default transport is SMTP" (settings level), "Unknown transport value is rejected", "Brevo
  transport without an API key" (unset and whitespace-only; error names `EMAIL_BREVO_API_KEY`),
  "API key is masked in settings output", "API key is ignored by the SMTP transport", "Unusable
  sender address" (error names `SMTP_FROM_ADDR`), plus: a root-settings validation error built
  from input that contains a secret (e.g. `AUTH_SECRET_KEY`, `SMTP_PASSWORD`) does not contain
  that secret — verify they fail under `task validate:backend`
- [x] 1.2 Add the stdlib-only `parse_sender_address` in
  `src/infrastructure/notifications/sender_address.py` with its own cases (bare address, display
  name, no `@`, empty local/domain part, CR/LF) in `tests/unit/test_sender_address.py` — verify
  those tests pass under `task validate:backend`
- [x] 1.3 Add `EmailSettings` (`EMAIL_` prefix, `transport`, `brevo_api_key`, key validator,
  `hide_input_in_errors=True`), the root `email` field, the root `require_brevo_sender_address`
  validator and root `hide_input_in_errors=True` in `src/infrastructure/config/settings.py` —
  verify 1.1 passes and `task validate:backend` is green
- [x] 1.4 Document the settings: `EMAIL_TRANSPORT` and `EMAIL_BREVO_API_KEY` (commented, with
  defaults) in `.env.example`; in `docs/self-hosting.md` add `EMAIL_*` to the prefix list and a
  short "Sending email through Brevo's API" paragraph (when to use it, verified sender in
  `SMTP_FROM_ADDR`, Brevo authorised-IP restriction, set the key before the transport, a missing
  key stops every worker task that loads settings, `SMTP_APPROVED_ALERT_RECIPIENTS` still
  applies); add `EMAIL_*` to the same prefix list in `frontend/content/docs/self-hosting.mdx` —
  verify every variable named in the docs exists in `settings.py` (`grep`), and
  `task validate:frontend` passes for the `.mdx` edit

## 2. Transport seam, SMTP transport and adapters (D2, D3, D5)

- [x] 2.1 Write failing tests in `tests/unit/test_email_adapters.py` with a recording
  `MailTransport` fake: `EmailNotificationSender` rejects a non-EMAIL channel; "Unapproved alert
  recipient" makes zero transport calls and raises the domain error; "Approval matching ignores
  case"; "Line break in the recipient" / "Line break in the subject" raise `ValueError` with zero
  transport calls for both adapters; `TransactionalEmailSender` passes recipient, subject and body
  through verbatim and "Invitations ignore the alert recipient list" — verify they fail under
  `task validate:backend`
- [x] 2.2 Add `MailTransport` and `reject_header_line_breaks` in
  `src/infrastructure/notifications/mail_transport.py` and `SmtpMailTransport` in
  `src/infrastructure/notifications/smtp_transport.py` (wraps `send_email_sync` via
  `asyncio.to_thread`; `_smtp.py` unchanged) — verify `task validate:backend` (mypy) is green
- [x] 2.3 Add `EmailNotificationSender` in
  `src/infrastructure/notifications/email_notification_sender.py` and `TransactionalEmailSender`
  in `src/infrastructure/notifications/transactional_email_sender.py`; turn
  `smtp_notification_sender.py` and `smtp_email_sender.py` into thin SMTP-bound subclasses with
  docstrings explaining why they remain — verify 2.1 passes and
  `tests/unit/test_email_transport_failures.py`, `tests/unit/test_smtp_email_sender.py` and
  `tests/unit/test_smtp_notification_sender.py` pass **unmodified**
  (`git diff --exit-code main -- <those three files>`), under `task validate:backend`

## 3. Brevo transport (D4)

- [x] 3.1 Write failing tests in `tests/unit/test_brevo_transport.py` using `httpx.MockTransport`
  (pattern of `tests/unit/test_httpx_webhook_sender.py`, no network): "Bare sender address",
  "Sender address with a display name", "Alert notification over Brevo" and "Invitation link body
  is sent verbatim" (method, exact URL, `api-key` header, JSON body has exactly the keys
  `sender`, `to` (one entry), `subject`, `textContent`); "Brevo accepts the message" for 200, 201
  and 202; "Brevo answers with a non-2xx status" for 302/307, 400, 401, 402, 403, 429, 500, 503;
  "Redirect is not followed" (handler records that no second request is made); "Invalid TLS
  certificate", "Brevo does not answer in time", "Brevo host unreachable", "Brevo DNS failure" as
  raised `httpx.ConnectError` / `httpx.ReadTimeout` / `httpx.ConnectTimeout`; every failure is
  `EmailDeliveryError` with the fixed message and a `__cause__` that holds no request or header;
  "Endpoint is not configurable" (with `HTTPS_PROXY` set via `monkeypatch`, the request still
  targets the constant) and the client is built with `follow_redirects=False`, `verify=True`,
  `trust_env=False` and a 10 s timeout — verify they fail under `task validate:backend`
- [x] 3.2 Write failing tests in `tests/unit/test_brevo_transport_failures.py` (mirroring
  `tests/unit/test_email_transport_failures.py`): "Invitation when Brevo is unavailable" (use case
  propagates; ASGI app answers `503 {detail, code}` with `code == "EmailDeliveryError"`); "Alert
  when Brevo is unavailable" and "Next evaluation retries after a failure" with
  `EvaluateAlertRules`, unit fakes from `tests/unit/conftest.py` and the Brevo transport on a
  `MockTransport` answering `500`; "Brevo error reply is not logged or returned" and "Email body
  is not logged" with `caplog` (a `401` body echoing key, recipient and sender; an invite link in
  the body) — verify they fail under `task validate:backend`
- [x] 3.3 Implement `BrevoApiMailTransport` and `BREVO_SEND_URL` in
  `src/infrastructure/notifications/brevo_transport.py` (client per send, internal status-only
  error for non-2xx, one `warning` log with host and status or error class) — verify 3.1 and 3.2
  pass under `task validate:backend`

## 4. Wiring (D6)

- [x] 4.1 Write failing tests in `tests/unit/test_mail_transport_factory.py`: "Default transport is
  SMTP" and "API key is ignored by the SMTP transport" return `SmtpMailTransport`; "Brevo transport
  carries both email kinds" returns `BrevoApiMailTransport` and `get_email_sender(settings)`
  returns a `TransactionalEmailSender` over it — verify they fail under `task validate:backend`
- [x] 4.2 Add `build_mail_transport` in
  `src/infrastructure/notifications/mail_transport_factory.py`; use it in
  `src/infrastructure/workers/tasks.py` (`_evaluate_alert_rules`: `EmailNotificationSender`) and
  `src/presentation/dependencies/providers.py` (`get_email_sender` keeps its name and signature,
  returns `TransactionalEmailSender`) — verify 4.1 passes, `task validate:backend` is green and
  OpenAPI/`schema.d.ts`/SDK drift checks report no change
- [x] 4.3 Add an integration test in `tests/integration/test_phase6_routers.py`: with a
  `get_email_sender` override that raises `EmailDeliveryError`, creating an invitation answers
  `503` with the client-safe envelope and listing invitations afterwards does not contain it
  ("Invitation when Brevo is unavailable", rollback half) — verify with
  `task validate:integration` (disposable Postgres/Redis only)

## 5. Integration checks and handoff

- [ ] 5.1 Run `task validate:backend`, `task validate:integration`, `task validate:security` and
  `task spec:validate` with the hookforge-validate skill — verify all pass and report their output
  Status 2026-11-18: `validate:backend`, `validate:integration`, `validate:frontend` and
  `spec:validate` pass; `validate:security` fails only on `npm audit` (SDK 8, frontend 39
  findings), identical on base `d7b5664` with unchanged lockfiles, so pre-existing. Left open
  until the Product Owner accepts or fixes those findings.
- [ ] 5.2 Write the scenario → test map (every scenario in `specs/email-delivery/spec.md` to a
  test) in the PR description; request an independent Codex review with hookforge-review — verify
  the review has no open P0/P1 finding

Archive note (2026-11-18): the Product Owner merged PR #31 (`67fd283`, Gate M), and this change was
archived at their request. 5.1 and 5.2 stay unticked because their verification was not fully met:
- 5.1: `validate:security` still fails only on the pre-existing `npm audit` findings described above.
- 5.2: the scenario → test map is in the PR #31 description, but PR #31 records no review or
  comment, so no independent Codex review is on record.

## Workflow follow-up

- Gate M: the Product Owner merges the PR.
- Gate G-PROD (separate, PO-instructed): Brevo API key, authorised-IP restriction off, verified
  sender, then `EMAIL_BREVO_API_KEY` before `EMAIL_TRANSPORT=brevo_api` on the Railway worker (and
  the API, per decision 1); trigger a test alert and confirm it is recorded `sent`.
- After merge: `/openspec-archive-change add-brevo-api-email-transport`, then `task spec:validate`.
- Optional follow-up outside this change: add `hide_input_in_errors=True` to `SmtpSettings` (its
  cleartext-auth error currently prints the raw `SMTP_PASSWORD`).
