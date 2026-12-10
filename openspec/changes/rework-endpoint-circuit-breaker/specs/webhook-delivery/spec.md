# Spec Delta

## MODIFIED Requirements

### Requirement: Endpoint circuit breaker
Each failed attempt SHALL extend the endpoint's failure streak, opening it at the database clock if none is open, and each successful attempt SHALL close it. On a failed attempt the endpoint SHALL be deactivated only when its streak holds at least `max_failure_count` failures (default 5) and opened at least the failure window ago (default 24 h, inclusive). While an endpoint is inactive, for any reason, its pending deliveries SHALL be paused.

#### Scenario: Short outage does not trip the breaker
- **GIVEN** an endpoint whose failure streak opened 10 minutes ago
- **WHEN** its fifth consecutive attempt fails
- **THEN** the endpoint stays active and its deliveries keep their retry schedule

#### Scenario: Fifth consecutive failure trips the breaker
- **GIVEN** an endpoint whose failure streak opened at least 24 hours ago and holds at least four failures
- **WHEN** another attempt fails
- **THEN** the endpoint becomes inactive

#### Scenario: The breaker is evaluated only on a failed attempt
- **GIVEN** an endpoint whose failure streak opened 30 hours ago and that has no due delivery
- **WHEN** no attempt is made
- **THEN** the endpoint stays active

#### Scenario: A success ends the streak
- **WHEN** any attempt to an endpoint succeeds, even if the worker's snapshot showed no open streak
- **THEN** the failure count and the streak start are cleared, and a later failure opens a new streak

#### Scenario: Backlog of a tripped endpoint
- **WHEN** a pending delivery is due for an inactive endpoint
- **THEN** no request is sent, no attempt is recorded, no failure metric or live-stream event is emitted, and the delivery stays pending with its attempt count and retry deadline unchanged

#### Scenario: Manual deactivation also pauses
- **WHEN** an admin deactivates an endpoint that has pending deliveries
- **THEN** those deliveries are paused, not dead-lettered

#### Scenario: Deactivation committed before the authorization read
- **GIVEN** an attempt is authorized when the worker, inside the delivery's locked transaction, reads its endpoint as active
- **WHEN** a deactivation commits before that read
- **THEN** no request is sent and the delivery is paused

#### Scenario: Deactivation committed after the authorization read
- **WHEN** a deactivation commits after the worker read its endpoint as active
- **THEN** that one request is still sent, its outcome is recorded, no further attempt starts, and a success does not re-activate the endpoint

#### Scenario: A paused delivery cannot be replayed
- **WHEN** a member replays a delivery that is paused (status `pending`)
- **THEN** the API responds 409 and nothing changes

#### Scenario: Replaying to an inactive endpoint
- **WHEN** a member replays a `dead_letter` delivery whose endpoint is inactive
- **THEN** the new delivery is created and stays paused until the endpoint is re-activated

#### Scenario: Retries can still run out before the breaker trips
- **GIVEN** an outage that lasts longer than a delivery's retry span (about 2.6 h of base delays, up to 3.12 h with jitter) and shorter than the failure window
- **WHEN** that delivery's fifth attempt fails
- **THEN** the delivery becomes `dead_letter` as today and remains replayable

## ADDED Requirements

### Requirement: Endpoint re-activation resumes paused deliveries
A workspace `admin` or `owner` with a JWT, or an API key of the workspace, SHALL be able to re-activate an endpoint. Re-activation SHALL clear the failure streak. Paused deliveries SHALL become eligible again with their stored retry deadline, attempt count and lease unchanged, and be enqueued by a later scan; deliveries dead-lettered before re-activation SHALL stay `dead_letter`. Members and viewers SHALL get 403, foreign endpoints 404.

#### Scenario: Re-activation resumes the backlog
- **GIVEN** an inactive endpoint with paused deliveries whose retry deadlines have passed
- **WHEN** an admin re-activates it
- **THEN** a later scan enqueues those deliveries without manual replay and their attempt counts are unchanged

#### Scenario: Resumed deliveries keep their identity
- **WHEN** a paused delivery is resumed and attempted
- **THEN** it keeps its delivery id, message id and envelope `id`, so receivers can still de-duplicate

#### Scenario: Re-activation before a deadline or lease expires
- **GIVEN** a paused delivery whose retry deadline or claim lease is still in the future
- **WHEN** the endpoint is re-activated
- **THEN** the delivery is not enqueued until that deadline and lease have passed

#### Scenario: Re-activation clears the streak
- **WHEN** an endpoint tripped by the breaker is re-activated
- **THEN** its failure count is zero and no streak is open

#### Scenario: Member cannot re-activate
- **WHEN** a `member` tries to re-activate an endpoint
- **THEN** the API responds 403 and the endpoint stays inactive

#### Scenario: Foreign endpoint
- **WHEN** a caller tries to re-activate an endpoint of another workspace
- **THEN** the API responds 404

### Requirement: Breaker state changes are atomic
Recording a failure, recording a success, deactivating and re-activating SHALL each update the breaker state (active flag, failure count, streak start) in one conditional statement scoped by endpoint id and workspace id, so concurrent workers and users cannot lose an update. A success SHALL NOT re-activate an endpoint, and editing other endpoint fields SHALL NOT change the breaker state.

#### Scenario: Concurrent success and failure
- **WHEN** a success and a failure for the same endpoint are recorded concurrently
- **THEN** the stored state equals one of the two serial orders, never a lost update

#### Scenario: Editing the URL keeps breaker state
- **GIVEN** an endpoint with an open failure streak of three failures
- **WHEN** an admin changes its URL
- **THEN** the failure count and the streak start are unchanged

#### Scenario: Deactivation wins over a concurrent outcome
- **WHEN** an admin deactivates an endpoint while a worker records a success or failure for it
- **THEN** the endpoint ends inactive and the outcome's count update is not lost
