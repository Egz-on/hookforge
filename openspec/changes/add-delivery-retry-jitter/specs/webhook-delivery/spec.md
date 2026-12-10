# Spec Delta

## MODIFIED Requirements

### Requirement: Durable retry schedule
After a failed attempt the delivery SHALL store a retry deadline: the failure time plus its base delay (60, 300, 1800, 7200 s; one attempt plus four retries) plus a random 0–20 % of that base delay, never earlier than the base delay. The deadline is when the delivery becomes eligible; a periodic scan (default every 30 s) enqueues it at or after that time, so send times are quantized to scan ticks and not FIFO. After the fifth failed attempt the delivery SHALL become `dead_letter`.

#### Scenario: First failure schedules the 60-second retry
- **WHEN** the first attempt of a delivery fails at time T
- **THEN** the delivery is pending with `next_retry_at` between T + 60 s and T + 72 s inclusive

#### Scenario: Retry is never earlier than the base delay
- **WHEN** the random source returns its minimum value for a failure at time T on attempt n
- **THEN** `next_retry_at` equals T plus the base delay for attempt n

#### Scenario: Simultaneous failures are spread
- **WHEN** 100 deliveries fail their first attempt at the same instant with a uniform random source
- **THEN** their stored retry deadlines are not all identical and all lie within [T + 60 s, T + 72 s]

#### Scenario: Retries exhausted
- **WHEN** the fifth attempt of a delivery fails
- **THEN** the delivery status becomes `dead_letter` and no further retry is scheduled

#### Scenario: The sampled deadline is stable
- **WHEN** a duplicate or stale task for the delivery runs before its stored retry deadline
- **THEN** no attempt is made and the stored deadline is unchanged
