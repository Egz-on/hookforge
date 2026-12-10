# Spec Delta

## Purpose

Defines the runtime support contract of the official JavaScript/TypeScript SDK: which Node.js
versions it declares and tests, how that floor is documented, and how webhook verification and
the realtime stream behave when the runtime lacks a platform API they need.

## ADDED Requirements

### Requirement: Declared Node.js floor
The JavaScript SDK SHALL declare Node.js 22 as its minimum supported runtime in its package
manifest. Every user-facing statement of the supported Node.js range (SDK README, the published
SDK documentation, the website's SDK copy and the SDK's own error messages) SHALL name that same
floor and SHALL NOT claim support for an older Node.js line.

#### Scenario: Manifest declares Node 22
- **WHEN** the SDK's package manifest is read
- **THEN** its `engines.node` range is `>=22`

#### Scenario: Documentation names the same floor
- **WHEN** the SDK README, the JavaScript SDK documentation page (MkDocs and website) and the website's JavaScript SDK copy are checked
- **THEN** each names Node 22 as the minimum supported Node.js version
- **AND** none of them claims support for Node 18, 20 or 21

### Requirement: Supported Node.js lines are tested
The SDK's automated checks SHALL run the JavaScript SDK test suite on the declared floor and on
each newer Node.js LTS line, so a runtime the SDK claims is never untested.

#### Scenario: CI covers the floor and newer LTS lines
- **WHEN** SDK CI runs for a change to the JavaScript SDK
- **THEN** the SDK test suite runs on Node 22, Node 24 and Node 26
- **AND** the check fails if the suite fails on any of them

#### Scenario: Local validation runs on the floor
- **WHEN** `task validate:sdk` runs
- **THEN** the JavaScript SDK checks execute on Node 22

#### Scenario: Shared signature vectors pass on every tested line
- **WHEN** the shared signature vectors are verified on a tested Node.js line
- **THEN** every vector marked valid returns its parsed payload
- **AND** every vector marked invalid rejects with `SignatureVerificationError`

### Requirement: Verification without Web Crypto fails with the documented error
When the runtime provides no Web Crypto API, webhook verification SHALL reject with
`SignatureVerificationError`, SHALL NOT return a payload and SHALL NOT surface any other error
type, so a receiver's documented error handling still rejects the request.

#### Scenario: Runtime without Web Crypto
- **GIVEN** a runtime with no global Web Crypto API
- **WHEN** a webhook is verified with a non-empty secret and a header that would otherwise be valid
- **THEN** verification rejects with `SignatureVerificationError`
- **AND** no payload is returned

#### Scenario: Runtime with Web Crypto is unaffected
- **GIVEN** a runtime with the global Web Crypto API
- **WHEN** the golden signature vector is verified
- **THEN** verification returns its parsed payload

### Requirement: Realtime stream WebSocket resolution
The realtime delivery stream SHALL use the runtime's global `WebSocket` when one exists and the
optional `ws` package otherwise. When neither is available it SHALL fail with an SDK error whose
message names Node 22+ or installing `ws` as the fix.

#### Scenario: Global WebSocket is used
- **GIVEN** a runtime with a global `WebSocket`
- **WHEN** a JWT-authenticated client starts the delivery stream
- **THEN** the stream connects through the global `WebSocket`

#### Scenario: No WebSocket implementation available
- **GIVEN** a runtime with no global `WebSocket` and no `ws` package installed
- **WHEN** a JWT-authenticated client starts the delivery stream
- **THEN** the stream fails with a `HookforgeError` whose message names Node 22+ and `ws`
