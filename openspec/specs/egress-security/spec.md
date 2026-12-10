# egress-security Specification

## Purpose
Ensure webhook deliveries can only reach public internet destinations the guard has vetted, and that a hostile receiver cannot exhaust or redirect the delivery worker.

## Requirements

### Requirement: Destination address policy
A webhook URL SHALL use `http` or `https`, and every address its host resolves to SHALL be a globally routable public unicast address. Private, loopback, link-local (including 169.254.169.254), reserved, multicast, unspecified and other non-global addresses, and IPv4-mapped IPv6 forms of them, SHALL be refused. (Current behaviour: `domain/services/ssrf_policy.py`, `application/services/webhook_url_guard.py`.)

#### Scenario: Registering a private target
- **WHEN** an endpoint is created or updated with a URL whose host resolves to 10.0.0.5
- **THEN** the API responds 422 and nothing is stored

#### Scenario: One of several resolved addresses is private
- **WHEN** a host resolves to one public and one loopback address
- **THEN** the URL is refused

### Requirement: Re-validation and connection pinning at delivery time
Before every attempt the worker SHALL resolve and validate the destination again and connect only to a vetted address, sending the original `Host` header and TLS SNI, so a DNS answer that changes after the check cannot reach an unvetted address. Connections SHALL NOT be reused across requests.

#### Scenario: Host rebinds to a private address after registration
- **WHEN** a registered endpoint's host resolves to a private address at delivery time
- **THEN** no connection is made and the attempt is recorded as failed (`blocked (ssrf)`)

### Requirement: Redirects and proxies are not followed
The delivery client SHALL NOT follow HTTP redirects and SHALL ignore proxy settings from the environment; TLS certificate verification SHALL always be on.

#### Scenario: Receiver redirects to an internal address
- **WHEN** the receiver responds 307 with `Location: http://127.0.0.1/`
- **THEN** no request is sent to 127.0.0.1 and the attempt is recorded as failed

### Requirement: Bounded response handling
The worker SHALL bound each attempt by a 5-second connect timeout and a 10-second total wall-clock deadline that includes reading the body, read at most the configured number of body bytes (default 4096) off the wire, request `Accept-Encoding: identity`, and omit (not decompress) any compressed response body.

#### Scenario: Slow-drip response body
- **WHEN** a receiver streams its response body slowly past the total deadline
- **THEN** the attempt ends at about 10 seconds and is recorded as a failed attempt

#### Scenario: Oversized response body
- **WHEN** a receiver returns a 1 MB body
- **THEN** at most the configured byte limit is read and stored

### Requirement: Explicit private-target opt-out
Self-hosters MAY set `HTTP_ALLOW_PRIVATE_TARGETS=true` to deliver to internal receivers; this SHALL disable the address policy and pinning entirely, and it SHALL default to `false`.

#### Scenario: Default configuration
- **WHEN** the setting is not configured
- **THEN** private destinations are refused
