# Proposal: send email through Brevo's HTTPS API as an alternative to SMTP

> **Product Owner decisions (2026-11-18): all four recommendations accepted ("Accept all four") —
> both email kinds follow `EMAIL_TRANSPORT`, `EMAIL_` setting names, Brevo only, standalone change.**
> Gate S is still closed until the PO records the approval below.

## Why

Hookforge sends every email (alert notifications and workspace invitations) over SMTP only. The
hosted deployment runs the Celery worker on Railway's Hobby plan, which blocks outbound SMTP: on
2026-11-18 an alert rule fired and its notification was recorded `failed` exactly 10 s later (the
SMTP connect timeout), while the same Brevo credentials worked from the API host and from a
developer machine. Alert email is therefore unavailable in production. Brevo, the provider already
configured, also accepts mail over its HTTPS API on port 443, which the worker can reach (it already
delivers webhooks over HTTPS).

## What Changes

- New setting `EMAIL_TRANSPORT` selects how email leaves the process: `smtp` (default, today's
  behaviour) or `brevo_api`.
- New secret setting `EMAIL_BREVO_API_KEY`, required when `EMAIL_TRANSPORT=brevo_api`; settings
  fail to load with a clear error when it is missing (the API refuses to start; the worker, which
  loads settings per task rather than at process start, fails each task that loads them).
- With `brevo_api`, both email paths (alert notifications and invitations) send through
  `POST https://api.brevo.com/v3/smtp/email`, a fixed HTTPS endpoint. The sender is
  `SMTP_FROM_ADDR`, unchanged.
- Everything that is transport-independent stays exactly as it is: the approved-alert-recipient
  rule (`SMTP_APPROVED_ALERT_RECIPIENTS`), the header-injection guard, the plain-text bodies, the
  client-safe `EmailDeliveryError` (invitations answer `503`; alerts record a `failed`
  notification and start no cooldown), and never logging recipients, bodies or credentials.
- Internal refactor: the two email adapters stop calling SMTP directly and send through a
  transport chosen once from settings. No public API, OpenAPI, database or SDK change.
- Not **BREAKING**: with no new variables set, behaviour is identical to today.

Out of scope: other providers (SendGrid, Postmark, Resend, SES); HTML email; retrying or queueing
a failed invitation email; a transactional outbox; bounce/complaint webhooks; renaming or moving
the existing `SMTP_*` variables; changing production configuration (that is a separate Gate
G-PROD step after merge).

No BMAD story exists for this: it is a standalone operational fix, not part of an epic in
`docs/planning/`. Per decision 4, no backlog item is recorded.

## Decisions

All four chosen by the Product Owner on 2026-11-18 ("Accept all four").

1. **Which emails use the selected transport: both (a)** — chosen by the Product Owner on
   2026-11-18. Alerts and invitations both follow `EMAIL_TRANSPORT` (one setting per process). One
   rule is simpler to operate and test, and each process (API, worker) still has its own
   environment, so they can differ if ever needed. (b, alerts only with invitations always on SMTP,
   not chosen.)
2. **Setting names: new `EMAIL_` prefix (a)** — chosen by the Product Owner on 2026-11-18.
   `EMAIL_TRANSPORT` and `EMAIL_BREVO_API_KEY`; the shared sender and recipient settings keep their
   `SMTP_` names for compatibility. (b, `SMTP_TRANSPORT`/`SMTP_BREVO_API_KEY`, not chosen: it reads
   as a contradiction.)
3. **Brevo only (a)** — chosen by the Product Owner on 2026-11-18. The transport seam makes another
   provider a small, separate change. (b, a generic "HTTP email API" with configurable URL and
   payload, not chosen: a configurable URL would be an operator-controlled outbound target and a
   payload template is untestable in general.)
4. **Planning record: standalone** — chosen by the Product Owner on 2026-11-18. No BMAD backlog
   item in `docs/planning/backlog/`; this is a small, self-contained fix.

## Capabilities

### New Capabilities
- `email-delivery`: how Hookforge sends email (alert notifications and invitations): transport
  selection, the Brevo HTTPS transport, recipient and header safety, and client-safe failure
  handling.

### Modified Capabilities
<!-- none: no existing spec covers email; tenancy, egress and webhook-delivery requirements are untouched -->

## Impact

- Code: `src/infrastructure/config/settings.py` (new `EmailSettings`),
  `src/infrastructure/notifications/` (transport seam, new Brevo transport, the two adapters),
  `src/infrastructure/workers/tasks.py` and `src/presentation/dependencies/providers.py` (wiring).
- Tests: unit tests for settings, both transports and both adapters; existing SMTP and
  transport-failure tests keep passing.
- Docs: `.env.example`, `docs/self-hosting.md`.
- Dependencies: none new (`httpx` is already a runtime dependency).
- Operations (after merge, Gate G-PROD): a Brevo API key, Brevo's IP blocking for API keys turned
  off, and `EMAIL_TRANSPORT=brevo_api` plus the key on the Railway worker (and on the API, per
  decision 1).

## Approval
- Status: APPROVED
- Approved-by: Egzon Ameti
- Date: 2026-11-18
