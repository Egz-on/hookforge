# email-delivery Specification

## Purpose
Defines how Hookforge sends email (alert notifications and workspace invitations): which transport
carries it, what reaches the mail provider, which recipients are allowed, and how a failed send is
reported without leaking credentials, recipients or provider replies.

## Requirements

### Requirement: Transport selection
The `EMAIL_TRANSPORT` setting SHALL select how a process sends all of its email, both alert
notifications and invitations. Accepted values are `smtp` and `brevo_api`; the default SHALL be
`smtp`, and with `smtp` every email SHALL be sent exactly as before this change, using the existing
`SMTP_*` settings.

#### Scenario: Default transport is SMTP
- **WHEN** a process starts with no `EMAIL_TRANSPORT` and no `EMAIL_BREVO_API_KEY` set
- **THEN** alert notifications and invitations are sent over SMTP using `SMTP_HOST`, `SMTP_PORT`,
  `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_ADDR` and `SMTP_USE_TLS`
- **AND** no request is made to the Brevo API

#### Scenario: Brevo transport carries both email kinds
- **WHEN** `EMAIL_TRANSPORT=brevo_api` and a valid `EMAIL_BREVO_API_KEY` are set
- **THEN** an alert notification is sent through the Brevo API
- **AND** an invitation email is sent through the Brevo API
- **AND** no SMTP connection is opened

#### Scenario: Unknown transport value is rejected
- **WHEN** settings are loaded with `EMAIL_TRANSPORT=sendgrid`
- **THEN** settings fail to load with a validation error naming `EMAIL_TRANSPORT`

### Requirement: Brevo API key is required for the Brevo transport
When `EMAIL_TRANSPORT=brevo_api`, settings SHALL fail to load unless `EMAIL_BREVO_API_KEY` is set
to a non-blank value. The error SHALL name the missing variable and SHALL NOT contain any secret
value. The API key SHALL be held as a secret and SHALL be masked wherever settings are rendered.

#### Scenario: Brevo transport without an API key
- **WHEN** settings are loaded with `EMAIL_TRANSPORT=brevo_api` and `EMAIL_BREVO_API_KEY` unset or
  blank
- **THEN** settings fail to load with an error that names `EMAIL_BREVO_API_KEY`
- **AND** the API process refuses to start

#### Scenario: API key is masked in settings output
- **WHEN** settings loaded with `EMAIL_BREVO_API_KEY=xkeysib-test-123` are rendered with `repr()`
  or `str()`
- **THEN** the output does not contain `xkeysib-test-123`

#### Scenario: API key is ignored by the SMTP transport
- **WHEN** settings are loaded with `EMAIL_TRANSPORT=smtp` and `EMAIL_BREVO_API_KEY` set
- **THEN** settings load successfully and email is sent over SMTP

### Requirement: Brevo sender address
With `EMAIL_TRANSPORT=brevo_api`, the sender of every email SHALL be taken from `SMTP_FROM_ADDR`,
accepting either a bare address or `Display Name <address>`. Settings SHALL fail to load when
`SMTP_FROM_ADDR` contains no usable email address.

#### Scenario: Bare sender address
- **WHEN** `SMTP_FROM_ADDR=alerts@example.com` and an email is sent through the Brevo API
- **THEN** the request's sender email is `alerts@example.com` and it carries no sender name

#### Scenario: Sender address with a display name
- **WHEN** `SMTP_FROM_ADDR=Hookforge Alerts <alerts@example.com>` and an email is sent through the
  Brevo API
- **THEN** the request's sender email is `alerts@example.com` and its sender name is
  `Hookforge Alerts`

#### Scenario: Unusable sender address
- **WHEN** settings are loaded with `EMAIL_TRANSPORT=brevo_api` and `SMTP_FROM_ADDR=not-an-address`
- **THEN** settings fail to load with an error that names `SMTP_FROM_ADDR`

### Requirement: Brevo request contents
The Brevo transport SHALL send each email as one `POST` to the fixed endpoint
`https://api.brevo.com/v3/smtp/email`, authenticated with the API key in the `api-key` header. The
JSON body SHALL contain the sender, exactly one recipient, the subject and the plain-text body
verbatim, and nothing else: no HTML part, no cc, bcc or reply-to, no template, no tracking tags.

#### Scenario: Alert notification over Brevo
- **WHEN** an alert rule fires for the approved recipient `ops@example.com` with
  `EMAIL_TRANSPORT=brevo_api`
- **THEN** exactly one `POST` is made to `https://api.brevo.com/v3/smtp/email`
- **AND** its `api-key` header equals the configured key
- **AND** its body has one recipient `ops@example.com`, the alert subject, and the alert text as
  the plain-text content, with no HTML content

#### Scenario: Invitation link body is sent verbatim
- **WHEN** an invitation is created for `new.member@example.com` with `EMAIL_TRANSPORT=brevo_api`
- **THEN** the request's plain-text content equals the invitation body built by the application,
  including the invite link, byte for byte
- **AND** the request has exactly one recipient, `new.member@example.com`

#### Scenario: Endpoint is not configurable
- **WHEN** any environment variable, including `HTTPS_PROXY`, is set to point elsewhere
- **THEN** the Brevo request still targets `https://api.brevo.com/v3/smtp/email` directly

### Requirement: Brevo success criterion
The Brevo transport SHALL treat a response with a 2xx status code as a successful send and every
other status code as a delivery failure.

#### Scenario: Brevo accepts the message
- **WHEN** the Brevo API answers `201 Created` to an alert notification
- **THEN** the notification is recorded as `sent`
- **AND** the recipient's alert cooldown starts

#### Scenario: Brevo answers with a non-2xx status
- **WHEN** the Brevo API answers `400`, `401`, `402`, `403`, `429`, `500` or `503`
- **THEN** the send is reported as an email-delivery failure

### Requirement: Brevo connection safety
The Brevo transport SHALL verify the server's TLS certificate, SHALL NOT follow HTTP redirects, and
SHALL abandon a request whose connect, write, read or pool wait exceeds 10 seconds; each of these
outcomes SHALL be reported as an email-delivery failure.

#### Scenario: Redirect is not followed
- **WHEN** the Brevo endpoint answers `307` with `Location: http://127.0.0.1/`
- **THEN** no request is made to `127.0.0.1`
- **AND** the send is reported as an email-delivery failure

#### Scenario: Invalid TLS certificate
- **WHEN** the TLS handshake with the Brevo endpoint fails certificate verification
- **THEN** the request is not retried without verification
- **AND** the send is reported as an email-delivery failure

#### Scenario: Brevo does not answer in time
- **WHEN** the Brevo endpoint does not respond within 10 seconds
- **THEN** the request is abandoned and the send is reported as an email-delivery failure

### Requirement: Approved alert recipients are enforced for every transport
Immediately before an alert notification is handed to any transport, the recipient SHALL be checked
against `SMTP_APPROVED_ALERT_RECIPIENTS` (exact, case-insensitive mailbox match). An unapproved
recipient SHALL cause no network activity. Invitation emails SHALL NOT be subject to this list.

#### Scenario: Unapproved alert recipient with the Brevo transport
- **WHEN** an alert rule fires for `someone@example.com`, which is not in
  `SMTP_APPROVED_ALERT_RECIPIENTS`, with `EMAIL_TRANSPORT=brevo_api`
- **THEN** no request is made to the Brevo API
- **AND** the notification is recorded as `failed` and no cooldown starts

#### Scenario: Unapproved alert recipient with the SMTP transport
- **WHEN** an alert rule fires for an unapproved recipient with `EMAIL_TRANSPORT=smtp`
- **THEN** no SMTP connection is opened
- **AND** the notification is recorded as `failed`

#### Scenario: Approval matching ignores case
- **WHEN** `SMTP_APPROVED_ALERT_RECIPIENTS=["ops@example.com"]` and an alert fires for
  `Ops@Example.com`
- **THEN** the notification is sent

#### Scenario: Invitations ignore the alert recipient list
- **WHEN** `SMTP_APPROVED_ALERT_RECIPIENTS` is empty and an invitation is created for
  `new.member@example.com`
- **THEN** the invitation email is sent

### Requirement: Line breaks in header fields are a caller error
For both transports, a recipient or subject containing a carriage return or line feed SHALL be
refused before any network activity, and SHALL be reported as an invalid request by the caller,
distinct from an email-delivery failure.

#### Scenario: Line break in the recipient
- **WHEN** a send is requested to `a@example.com\nBcc: b@example.com` with either transport
- **THEN** no SMTP connection or HTTP request is made
- **AND** the error is a caller error, not an email-delivery failure

#### Scenario: Line break in the subject
- **WHEN** a send is requested with the subject `Alert\r\nBcc: b@example.com` with either transport
- **THEN** no SMTP connection or HTTP request is made
- **AND** the error is a caller error, not an email-delivery failure

### Requirement: Transport failures become one client-safe delivery error
Every transport failure, for either transport, SHALL be reported to the application as the same
email-delivery failure with a fixed, client-safe message: refused or unreachable host, DNS failure,
timeout, TLS failure, authentication failure, rejection by the server, and any non-2xx Brevo
status including 401, 429 and 5xx.

#### Scenario: Brevo host unreachable
- **WHEN** connecting to the Brevo endpoint fails because the host is unreachable or refuses the
  connection
- **THEN** the send is reported as an email-delivery failure with the fixed client-safe message

#### Scenario: Brevo DNS failure
- **WHEN** `api.brevo.com` cannot be resolved
- **THEN** the send is reported as an email-delivery failure with the fixed client-safe message

#### Scenario: Brevo rejects the API key
- **WHEN** the Brevo API answers `401 Unauthorized`
- **THEN** the send is reported as an email-delivery failure with the fixed client-safe message

#### Scenario: Brevo rate limit
- **WHEN** the Brevo API answers `429 Too Many Requests`
- **THEN** the send is reported as an email-delivery failure with the fixed client-safe message

#### Scenario: SMTP failures are unchanged
- **WHEN** the SMTP transport fails to connect, resolve, time out, negotiate TLS, authenticate or
  have its message accepted
- **THEN** the send is reported as an email-delivery failure with the fixed client-safe message,
  as before this change

### Requirement: Invitation email failure answers 503 and rolls back
When the invitation email cannot be delivered, creating the invitation SHALL answer HTTP `503` with
the body `{detail, code}` (the fixed client-safe message and `EmailDeliveryError`), and the
invitation SHALL NOT be stored.

#### Scenario: Invitation when Brevo is unavailable
- **WHEN** an owner creates an invitation and the Brevo API answers `503`
- **THEN** the API responds `503` with `code` `EmailDeliveryError` and the fixed client-safe
  `detail`
- **AND** no invitation for that address exists afterwards

### Requirement: Alert email failure records a failed notification
When an alert notification cannot be delivered, a `failed` notification SHALL be recorded, the
recipient's cooldown SHALL NOT start, the next evaluation SHALL try again, and the remaining rules
in the same evaluation SHALL still be processed.

#### Scenario: Alert when Brevo is unavailable
- **WHEN** an alert rule fires and the Brevo API answers `500`
- **THEN** a `failed` notification is recorded for that rule
- **AND** no cooldown starts for the recipient
- **AND** the evaluation task completes without raising

#### Scenario: Next evaluation retries after a failure
- **WHEN** an alert send failed and the rule still meets its threshold on the next evaluation
- **THEN** the notification is attempted again

### Requirement: Credentials, recipients and provider replies are never disclosed
The Brevo API key, the SMTP password, the recipient address, the email body and the text of any
provider response SHALL NOT appear in log records, in API responses, or in the email-delivery
failure's message. Logs MAY name the transport, the provider host, the HTTP status code and the
error class.

#### Scenario: Brevo error reply is not logged or returned
- **WHEN** the Brevo API answers `401` with a body that echoes the API key, the recipient and the
  sender
- **THEN** no log record contains the API key, the recipient address or any text from that body
- **AND** the API response and the failure's message contain none of them

#### Scenario: Email body is not logged
- **WHEN** an invitation email containing an invite link fails to send through either transport
- **THEN** no log record contains the invite link or the recipient address
