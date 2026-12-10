# tenancy-authz Specification

## Purpose
Define who may call the API and how every workspace's data stays invisible to every other workspace, for both human (JWT) and machine (API key) callers.

## Requirements

### Requirement: Authentication methods
The API SHALL accept `Authorization: Bearer <access JWT>` for humans, with the active workspace taken from the `X-Workspace-Id` header and verified against the user's membership, and `Authorization: ApiKey <key>` for machines, where the key is bound to exactly one workspace. Missing, invalid, expired or inactive credentials SHALL get 401. (Current behaviour: `presentation/dependencies/auth.py`.)

#### Scenario: Expired access token
- **WHEN** a request carries an expired JWT
- **THEN** the API responds 401

#### Scenario: API key scopes the workspace
- **WHEN** a request authenticates with an API key of workspace W
- **THEN** every workspace-scoped operation acts on W only

### Requirement: Workspace isolation
Every workspace-scoped read and write SHALL be filtered by the caller's workspace. A reference to a resource of another workspace, or to an unknown id, SHALL be answered with 404 — never 403 — so that existence is not revealed.

#### Scenario: Foreign endpoint id
- **WHEN** a caller of workspace W requests an endpoint that belongs to workspace V
- **THEN** the API responds 404, exactly as for an id that does not exist

### Requirement: Role hierarchy
Workspace members SHALL hold one role of `owner` > `admin` > `member` > `viewer`. A route that requires a minimum role SHALL answer 403 to an authenticated member below it; a caller that is not a member of the path's workspace SHALL get 404. (Current behaviour: `presentation/dependencies/rbac.py`.)

#### Scenario: Viewer attempts a member action
- **WHEN** a `viewer` calls a route that requires `member`
- **THEN** the API responds 403

#### Scenario: Non-member names the workspace in the path
- **WHEN** an authenticated user who is not a member of workspace W calls a W-scoped membership route
- **THEN** the API responds 404

### Requirement: API keys carry no role
API keys SHALL NOT perform actions reserved for an identified human (JWT-only actions such as delivery replay and membership management); such requests SHALL get 403.

#### Scenario: API key manages members
- **WHEN** a membership-management route is called with an API key
- **THEN** the API responds 403

### Requirement: Authentication rate limiting
Login and registration SHALL be rate limited per credential and per client IP using fixed windows stored in Redis; requests over the limit SHALL get 429.

#### Scenario: Repeated failed logins
- **WHEN** login attempts for one email exceed the configured limit within the window
- **THEN** further attempts in that window get 429
