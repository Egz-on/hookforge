# webhook-delivery Specification

## Purpose
Turn each accepted event into per-endpoint deliveries that are signed, delivered at least once, retried on a fixed durable schedule, dead-lettered when exhausted, and replayable — without crossing workspaces.

## Requirements

### Requirement: Event fan-out
The system SHALL store each accepted event as one message and create exactly one pending delivery per active endpoint in the same workspace that subscribes to the event type. Inactive endpoints and other workspaces' endpoints SHALL receive no delivery. (Current behaviour: `application/use_cases/dispatch_event.py`.)

#### Scenario: Two subscribed endpoints and one inactive endpoint
- **GIVEN** workspace W has active endpoints A and B subscribed to `order.created` and an inactive endpoint C subscribed to it
- **WHEN** an `order.created` event is dispatched in W
- **THEN** one message and two pending deliveries (for A and B) are created and C receives none

#### Scenario: Other workspaces are never targeted
- **WHEN** an event is dispatched in workspace W
- **THEN** no delivery is created for any endpoint of another workspace

### Requirement: Idempotent dispatch
The system SHALL treat a dispatch that repeats an idempotency key already used in the same workspace as a duplicate: it SHALL return the original message id and its delivery ids flagged as duplicate and SHALL create no new message or delivery. Concurrent duplicates SHALL resolve to the single stored winner via a unique (workspace_id, idempotency_key) constraint.

#### Scenario: Sequential repeat
- **WHEN** a client dispatches an event with idempotency key K and then dispatches again with key K in the same workspace
- **THEN** the second response carries the first message id, the same delivery ids and `duplicate = true`, and no new delivery exists

#### Scenario: Concurrent repeat
- **WHEN** two dispatches with the same key race past the application check
- **THEN** exactly one message is stored and the loser returns it as a duplicate

### Requirement: Payload validation
The system SHALL reject, with HTTP 422, an unknown event type or a payload that cannot be serialised as strict JSON (including NaN or Infinity), before anything is stored.

#### Scenario: NaN in the payload
- **WHEN** an event payload contains a NaN value
- **THEN** the API responds 422 and no message or delivery is stored

### Requirement: Signed at-least-once delivery envelope
Each attempt SHALL POST a JSON body `{"event_type", "id", "payload"}` (sorted keys, compact) where `id` is the message id, with header `X-Hookforge-Signature: t=<unix-seconds>,v1=<hex HMAC-SHA256(endpoint secret, "<t>." + body)>`. Delivery is at-least-once: receivers MUST de-duplicate by `id`.

#### Scenario: Receiver verifies the signature
- **WHEN** a receiver recomputes HMAC-SHA256 over `"<t>." + raw body` with the endpoint secret
- **THEN** it equals the `v1` value of `X-Hookforge-Signature`

#### Scenario: A retried attempt carries the same message id
- **WHEN** a delivery is attempted twice
- **THEN** both requests carry the same envelope `id`

### Requirement: Attempt outcome and recording
An attempt SHALL succeed only on an HTTP 2xx response; any other status, a timeout, a transport or TLS error, or a blocked destination SHALL count as a failed attempt. Every attempt SHALL be recorded with its number, status code (if any), latency and the response body truncated to the configured byte limit (default 4096).

#### Scenario: Redirect response is a failure
- **WHEN** the receiver answers 302
- **THEN** the attempt is recorded as failed with status 302 and the redirect is not followed

### Requirement: Durable retry schedule
After a failed attempt the delivery SHALL be retried after 60, 300, 1800 and 7200 seconds (one initial attempt plus four retries), computed from the failure time and stored in the database; a periodic scan (default every 30 s) SHALL re-enqueue due deliveries. After the fifth failed attempt the delivery SHALL become `dead_letter`. The current schedule applies no jitter.

#### Scenario: First failure schedules the 60-second retry
- **WHEN** the first attempt of a delivery fails at time T
- **THEN** the delivery is pending with `next_retry_at` = T + 60 s

#### Scenario: Retries exhausted
- **WHEN** the fifth attempt of a delivery fails
- **THEN** the delivery status becomes `dead_letter` and no further retry is scheduled

### Requirement: Stale and duplicate tasks are no-ops
A worker task SHALL perform no attempt when its delivery is not `pending` or when the delivery's `next_retry_at` is in the future, so at-least-once task delivery never shortens backoff or resurrects a terminal delivery.

#### Scenario: Task for a succeeded delivery
- **WHEN** a duplicate task runs for a delivery already in `success`
- **THEN** no HTTP request is made and the delivery is unchanged

### Requirement: Lost-task rescue
Every delivery created by dispatch SHALL be seeded so that, if its first task is lost, the periodic scan re-enqueues it once a 60-second claim expires; scanned deliveries SHALL be claimed for 60 seconds so overlapping scans do not enqueue them twice.

#### Scenario: Broker lost the first task
- **WHEN** a pending delivery's task never runs
- **THEN** the scan re-enqueues the delivery after its 60-second claim expires

### Requirement: Endpoint circuit breaker
Each failed attempt SHALL increment the endpoint's failure count and a successful attempt SHALL reset it to zero. When the count reaches the endpoint's maximum (default 5), the endpoint SHALL be deactivated. A pending delivery for an inactive endpoint SHALL be dead-lettered on its next run without an HTTP attempt, with reason `endpoint_inactive`.

#### Scenario: Fifth consecutive failure trips the breaker
- **GIVEN** an endpoint with four consecutive failed attempts across any of its deliveries
- **WHEN** a fifth attempt fails
- **THEN** the endpoint becomes inactive

#### Scenario: Backlog of a tripped endpoint
- **WHEN** a pending delivery runs for an inactive endpoint
- **THEN** it becomes `dead_letter` with reason `endpoint_inactive` and no request is sent

### Requirement: Replay
A workspace member (role `member` or higher) with a JWT SHALL be able to replay a `failed` or `dead_letter` delivery. Replay SHALL create a new message (same event type and payload, new id, no idempotency key) and a new pending delivery of it to the same endpoint, record a replay job, leave the original unchanged and respond 202. Other statuses SHALL get 409, API keys 403, and foreign or unknown deliveries 404.

#### Scenario: Replaying a dead-lettered delivery
- **WHEN** a member replays a `dead_letter` delivery with a JWT
- **THEN** the API responds 202, a new message with a different id and a new pending delivery of it exist, and the original is still `dead_letter`

#### Scenario: Replaying a successful delivery
- **WHEN** a member replays a `success` delivery
- **THEN** the API responds 409

#### Scenario: Replay with an API key
- **WHEN** a replay is requested with an API key
- **THEN** the API responds 403
