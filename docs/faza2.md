# Phase 2 — Auth & API Keys (Weeks 4-6)

> **Goal:** Developers register, receive JWT tokens + API keys, and every request to the API is verified and tied to a workspace. Without this layer, no one can use Hookforge securely.

---

## Before you start — current state

Phase 1 left some gaps that Phase 2 fills. Keep them in mind before writing code:

| State | Detail | Action in Phase 2 |
|---|---|---|
| `User` is missing | `Workspace.owner_id` points to a user UUID that has no entity | Create the `User` entity |
| Repo interfaces incomplete | Only endpoint / webhook_message / delivery_attempt exist | Add `UserRepository`, `WorkspaceRepository`, `ApiKeyRepository` (domain) + `RefreshTokenStore` (port in application — not domain) |
| Inconsistent value objects | `EndpointURL`/`EventType` are inline in `endpoint.py`, while `value_objects/*.py` are empty | Decision: **inline VOs** in the entity (like `endpoint.py`) — `Email`/`Password` in `user.py`; the `value_objects/` folder was deleted from `src/domain/` (no unused empty files remain) |
| `ApiKey` exists | Has `validate / record_usage / revoke` — a good base | Reuse it; add only `ApiKeyRepository` |
| `constants.py` anticipates auth | Has `Security.MIN/MAX_PASSWORD_LENGTH`, `RateLimitDefaults` | Use these, don't duplicate them |
| No tests | The `tests/` folder is empty | Build `tests/unit/` + `tests/integration/` |
| No auth libraries | `pyjwt`, `bcrypt`, `email-validator` missing from `pyproject.toml` | ✔ Added — `pyjwt`, `bcrypt`, `email-validator` are already in `pyproject.toml` |

---

## Architecture decisions

Four decisions that shape the whole phase:

| Decision | Choice | Why |
|---|---|---|
| **Persistence** | SQLAlchemy + Alembic **now** (auth tables only: `users`, `workspaces`, `api_keys`) | `faza2.md` requires *integration tests with a real DB*. Phase 3 adds the webhook tables. Teaches migrations earlier. |
| **Refresh tokens** | Stored & **revocable** (in Redis with TTL) + rotation | Enables logout/revoke and token theft detection. Teaches more than stateless. |
| **Libraries** | **PyJWT** (tokens) + **bcrypt** (passwords) | Well-maintained, modern standard. API keys remain **SHA-256** (high entropy → no salt needed, a deterministic hash is needed for lookup). |
| **Hashing — two different mechanisms** | Passwords → bcrypt; API keys → SHA-256 | Passwords are low-entropy → they need a slow hash + salt. API keys are random 32B → fast SHA-256 suffices and allows O(1) lookup. |

**Architectural style:** **Hexagonal (Ports & Adapters) + DDD tactical.** Hexagonal provides the macro shape (core isolated from I/O with `ports/` + `adapters` in `infrastructure/`); DDD provides the internal modeling (entities, value objects, aggregates, repositories, **Domain Services** & **Application Services**). We share the *Dependency Rule* with Clean Architecture and keep the **Use Case** layer, but grouped **per resource** (one class with multiple methods), not one Interactor per action. **Application Services** (`application/services/`) arise only when orchestration is shared across different use cases. (Full clarification in the in-depth section.)

**Design decisions (resolved)** — full reasoning in the *"In-depth clarifications — design decisions"* section below:

| Decision | Choice |
|---|---|
| Where **token exceptions** live | `application/exceptions.py` — they are a mechanism (JWT), not a business rule |
| **ORM ↔ domain mapping** | **Approach A** — separate SQLAlchemy models + `to_domain/to_model` mappers |
| **Action orchestration** | **Use Cases** grouped per resource: `AuthUseCases`, `ApiKeyUseCases` (methods inside). **Application Services** (`application/services/`) only when logic is shared across use cases — empty in Phase 2 |
| **API key generation** | **Domain Service** `domain/services/api_key_generator.py` (stdlib `secrets`+`hashlib`) |
| **Value objects** | **Inline** in the entity (like `endpoint.py`): `Email`/`Password` in `user.py` |

---

## What we're building

Two authentication mechanisms that coexist:

```
1. JWT  → for humans (dashboard / login session)
   Authorization: Bearer <access_jwt>

2. API key → for machines (programmatic integration with the API)
   Authorization: ApiKey hf_live_xxxxxxxxxxxx
```

Both resolve into an **AuthContext** (workspace_id + identity), which every protected endpoint receives. The workspace is the multi-tenant isolation unit: every endpoint/webhook/api_key belongs to a workspace.

---

## Expanded checklist

### A. Domain
- [x] `User` entity (email, password_hash, is_active, last_login_at, created_at)
- [x] `Email` value object (format validation in `__post_init__`)
- [x] (Optional) `Password` value object — enforce `MIN/MAX_PASSWORD_LENGTH`
- [x] New exceptions: `UserAlreadyExistsError`, `InvalidCredentialsError`, `UserInactiveError`, `InvalidEmailError`, `WeakPasswordError`, `ApiKeyNotFoundError`
- [x] `UserRepository`, `WorkspaceRepository`, `ApiKeyRepository` (ABC) — persist domain entities

### B. Application
- [x] Ports: `PasswordHasher`, `TokenService`, `RateLimiter`, `RefreshTokenStore` (ABC/Protocol)
- [x] `ApiKeyGenerator` — **Domain Service** (`domain/services/`, stdlib `secrets` + `hashlib`)
- [x] **Use Cases** (grouped per resource): `AuthUseCases` (register/authenticate/refresh/logout), `ApiKeyUseCases` (create/revoke/list)
- [x] **Application Services** (`application/services/`) — **closed decision:** none in Phase 2 (the folder holds only the empty placeholder `signature_service.py`, destined for Phase 3 — HMAC). Created only when the same orchestration is shared across ≥2 different use cases
- [x] DTOs: `TokenPair`, `AuthContext`, `CreateApiKeyResult` (raw key once), `RegisterUserResult`, `ApiKeyView`
- [x] Auth exceptions (mechanism): `InvalidTokenError`, `ExpiredTokenError`, `RevokedTokenError`

### C. Infrastructure
- [x] SQLAlchemy models: `UserModel`, `WorkspaceModel`, `ApiKeyModel` + mappers ↔ domain
- [x] Async engine + session factory (asyncpg)
- [x] Alembic init + first migration (users, workspaces, api_keys)
- [x] Repo impl: `SqlAlchemy{User,Workspace,ApiKey}Repository`
- [x] Security impl: `JwtTokenService` (`BcryptPasswordHasher` ✔ already exists — see §6 of Infrastructure)
- [x] Redis: `RedisRateLimiter`, `RedisRefreshTokenStore`
- [x] `Settings` (pydantic-settings): DB_URL, REDIS_URL, JWT_SECRET, TTLs, rate limits

### D. Presentation
- [x] Routers: `auth` (register/login/refresh/logout), `api_keys` (create/list/delete)
- [x] Pydantic schemas (request/response) + `EmailStr`
- [x] Dependencies / DI: `get_db_session`, `get_redis`, `get_current_workspace` (Bearer + ApiKey)
- [x] Rate-limit dependency/middleware
- [x] Exception handlers: domain/auth error → HTTP status

### E. Tests
- [x] Unit: VO, entity, hasher, token service, api-key generator, application services (fake repos)
- [x] Integration: register→login→create key→protected call→refresh→logout→429
- [x] `conftest.py`: fixtures (db session with rollback, AsyncClient, dependency overrides)

---

## Flow diagrams

### Register
```
POST /api/v1/auth/register { email, password, workspace_name }
        │
        ▼
  Email VO valid?  ──no──► 422 InvalidEmailError
        │ yes
  Password length OK? ──no──► 422 WeakPasswordError
        │ yes
  Email taken? (UserRepository.get_by_email) ──yes──► 409 UserAlreadyExistsError
        │ no
  hash = PasswordHasher.hash(password)
  User(email, password_hash=hash)
  Workspace(name=workspace_name, owner_id=user.id)
  ── save user + workspace ATOMICALLY (one transaction) ──
        │
        ▼
  201 { user_id, workspace_id }      (no tokens — login separately)
```

### Login
```
POST /api/v1/auth/login { email, password }
        │
        ▼
  user = UserRepository.get_by_email(email)
  user is None? ────────────────┐
        │ no                     │  (don't reveal if it exists!)
  PasswordHasher.verify(pw, hash)?│
        │ no ───────────────────►├──► 401 InvalidCredentialsError (generic)
        │ yes                    │
  user.ensure_active() ──no──► 403 UserInactiveError
        │
  user.record_login()
  access  = TokenService.create_access(user.id)     # ~15 min
  refresh = TokenService.create_refresh(user.id)    # ~7 days, has jti
  RefreshTokenStore.store(jti, user.id, exp)    # Redis, TTL=exp
        │
        ▼
  200 TokenPair { access_token, refresh_token, token_type, expires_in }
```

### Refresh + rotation (reuse detection)
```
POST /api/v1/auth/refresh { refresh_token }
        │
        ▼
  claims = TokenService.decode(refresh_token)   # verifies signature + exp + type==refresh
        │ invalid/expired ──► 401 Invalid/ExpiredTokenError
        ▼
  RefreshTokenStore.exists(jti)?
        │ no  ──► 401 RevokedTokenError
        │        (unknown jti = possibly stolen/reused
        │         → optional: revoke_all_for_user(user_id))
        │ yes
  RefreshTokenStore.revoke(jti)            # rotation: burn the old one
  access_new  = create_access(user_id)
  refresh_new = create_refresh(user_id)         # new jti
  store(jti_new, user_id, exp)
        ▼
  200 TokenPair (new)
```

### API key auth (for every request to a protected endpoint)
```
Authorization: ApiKey hf_live_<raw>
        │
        ▼
  key_hash = sha256(raw)
  ApiKeyRepository.get_by_hash(key_hash)  ──None──► 401
        │
  api_key.validate()   # raises ApiKeyInactiveError / ApiKeyExpiredError → 401
  api_key.record_usage()   # last_used_at = now
        ▼
  AuthContext(workspace_id=api_key.workspace_id, method=API_KEY)
```

---

## Domain layer

### `User` — who is registering?
| Field | Type | Purpose |
|---|---|---|
| `id` | `UUID` | Unique identifier (default `uuid4`) |
| `email` | `Email` | Login identity (unique) |
| `password_hash` | `str` | bcrypt hash — **never** plain text |
| `is_active` | `bool` | Active/inactive (default `True`) |
| `last_login_at` | `datetime \| None` | Last time they logged in |
| `created_at` | `datetime` | Timestamp (UTC) |

**Methods (no crypto logic — the domain stays pure):**
- `record_login() -> None` — `last_login_at = now(UTC)`
- `deactivate() -> None` / `activate() -> None`
- `ensure_active() -> None` — raises `UserInactiveError` if inactive (same as `Endpoint.ensure_active`)

> **Clean Arch note:** `User` does **not** know what bcrypt is. Password verification is done by `PasswordHasher` (port) outside the entity — the domain imports zero external libraries.

### `Email` — value object
- `@dataclass(frozen=True)`, field `value: str`
- `__post_init__`: validates basic format (has `@`, has a domain with a dot). Raises `InvalidEmailError`.
- **Inline in `src/domain/entities/user.py`** (like `EndpointURL`/`EventType` in `endpoint.py`); the `value_objects/` folder was deleted from `src/domain/`.

### `Password` — value object (implemented)
- Enforces `Security.MIN_PASSWORD_LENGTH` / `MAX_PASSWORD_LENGTH` in `__post_init__` → `WeakPasswordError`.
- Transient (never stored — only the hash goes to `User`). Inline in `user.py`. bcrypt's 72-byte limit is an infra concern in the hasher, not here.

### New exceptions (`domain/exceptions/domain_exceptions.py`)
```
HookforgeError
├── UserAlreadyExistsError      # email already registered → 409
├── InvalidCredentialsError     # wrong email/password (generic!) → 401
├── UserInactiveError           # deactivated user → 403
├── InvalidEmailError           # invalid email format → 422
├── WeakPasswordError           # password too short → 422
└── ApiKeyNotFoundError         # api key doesn't exist or belongs to another workspace → 404
```

### Repository interfaces (ABC, `async`, like the existing ones)

**`UserRepository`**
| Method | Returns | Purpose |
|---|---|---|
| `save(user)` | `None` | Insert or update |
| `get_by_id(user_id)` | `User \| None` | Lookup |
| `get_by_email(email)` | `User \| None` | Login + duplicate check |

**`WorkspaceRepository`**
| Method | Returns |
|---|---|
| `save(workspace)` | `None` |
| `get_by_id(workspace_id)` | `Workspace \| None` |
| `get_by_owner(owner_id)` | `Workspace \| None` |

> **Known gap (erd.md §4):** `get_by_owner` returns a **single** workspace → the current model is 1 user : 1 workspace. Sufficient for Phase 2; Phase 6 adds `workspace_members` (M:N with roles) and this method gets revisited then.

**`ApiKeyRepository`**
| Method | Returns | Purpose |
|---|---|---|
| `save(api_key)` | `None` | Insert/update |
| `get_by_hash(key_hash)` | `ApiKey \| None` | **The critical lookup** during auth |
| `get_by_id(api_key_id)` | `ApiKey \| None` | Revoke/management |
| `get_by_workspace_id(workspace_id)` | `list[ApiKey]` | Listing (never returns hash/raw) |

> **`RefreshTokenStore` is NOT here.** Refresh tokens are an auth **mechanism**, not a domain entity (there is no `RefreshToken` entity, no business rules) — so its port lives in **`application/ports`**, not in `domain/repositories`. See *Ports* in the Application layer. The three repositories above persist real domain entities (`User`, `Workspace`, `ApiKey`).

---

## Application layer

### Ports (TOOL interfaces in `application/ports/`, impl in `infrastructure/`)

> **Why `ports/` and not `services/`?** Port = interface for a **technical tool** (bcrypt/JWT/Redis), not for a domain entity → it is not a *repository*. (Action orchestration lives in **`application/use_cases/`**; `application/services/` hosts **Application Services** only when logic is shared across use cases; pure domain logic like `ApiKeyGenerator` goes to `domain/services/` as a **Domain Service**.) Rule: depends on the outside / replaceable → **port**; pure stdlib logic over the domain → **Domain Service**; orchestration of one action → **Use Case**; orchestration shared across use cases → **Application Service**.

**`PasswordHasher`** (ABC/Protocol)
- `hash(plain: str) -> str`
- `verify(plain: str, hashed: str) -> bool`

**`TokenService`** (ABC/Protocol)
- `create_access(user_id: UUID) -> str` — short TTL (`ACCESS_TOKEN_TTL`)
- `create_refresh(user_id: UUID) -> tuple[str, str]` — returns `(token, jti)`
- `decode(token: str) -> TokenClaims` — verifies signature/exp/`type`; raises `Invalid/ExpiredTokenError`

**`RateLimiter`** (ABC/Protocol)
- `check(key: str, limit: int, window_seconds: int) -> RateLimitResult` — `{allowed, remaining, retry_after}`

**`RefreshTokenStore`** (ABC/Protocol) — a **mechanism** port, not a domain repository; works with primitives (jti, user_id, expires_at), zero imports from `domain`. Impl: Redis with TTL.
- `store(jti: str, user_id: UUID, expires_at: datetime) -> None` — store with TTL
- `exists(jti: str) -> bool` — whether it is valid/unrevoked
- `revoke(jti: str) -> None` — logout / rotation
- `revoke_all_for_user(user_id: UUID) -> None` — reuse detection / "logout everywhere"

> For `revoke_all_for_user` a secondary index is needed: also store a set `user_refresh:{user_id}` → {jti...}.

### `ApiKeyGenerator` — **Domain Service** (`domain/services/`, stdlib)
> Domain policy over the `ApiKey` aggregate (how it is minted + the hash for lookup); stdlib is allowed in the domain. Also reused during auth (hash raw → `get_by_hash`). Called by `ApiKeyUseCases.create` (use case). **(Implemented: `generate()` + `hash_key()`.)**
- `generate() -> tuple[str, str]` → `(raw, key_hash)`
  - `raw = "hf_live_" + secrets.token_urlsafe(32)` (prefix for identification + secret scanning)
  - `key_hash = hashlib.sha256(raw.encode()).hexdigest()`
- Comparison during auth with `hmac.compare_digest` (anti timing-attack).

### Use Cases — the actions (input → steps → output)

These 7 actions are grouped into **2 Use Cases** (one class per resource, methods inside): **`AuthUseCases`** (register/authenticate/refresh/logout) + **`ApiKeyUseCases`** (create/revoke/list). Use case = thin orchestrator: **zero business logic** (the rules live in entities/VOs/Domain Services), calls ports + repos directly, returns a DTO at the boundary. Logic shared only among methods of the **same** use case stays a **private method** (not an Application Service) — e.g. `AuthUseCases._issue_token_pair` (issue access+refresh + store jti), used by `authenticate` and `refresh`.

| Action (method) | Input | Key steps | Output |
|---|---|---|---|
| `AuthUseCases.register` | email, password, workspace_name | validate → check duplicate → hash → create User+Workspace **atomically** | `RegisterUserResult` |
| `AuthUseCases.authenticate` | email, password | get_by_email → verify → ensure_active → record_login → `_issue_token_pair` | `TokenPair` |
| `AuthUseCases.refresh` | refresh_token | decode → exists(jti)? → revoke(jti) → `_issue_token_pair` | `TokenPair` |
| `AuthUseCases.logout` | refresh_token | decode → revoke(jti) | `None` |
| `ApiKeyUseCases.create` | workspace_id, name | generate → ApiKey(key_hash) → save | `CreateApiKeyResult` (raw **once**) |
| `ApiKeyUseCases.revoke` | workspace_id, api_key_id | get → authorize (belongs to the workspace? otherwise `ApiKeyNotFoundError`) → revoke → save | `None` |
| `ApiKeyUseCases.list` | workspace_id | get_by_workspace_id | `list[ApiKeyView]` (no hash) |

> **Atomicity of `RegisterUser`:** user + workspace must be saved in **one transaction**. If the workspace fails after the user, don't leave a user without a workspace. Consider a `UnitOfWork` or pass the same `session` to both repos (see DI below).

### DTOs (`application/dtos/`) — simple dataclasses, **not Pydantic**
- `TokenPair(access_token, refresh_token, token_type="bearer", expires_in)`
- `AuthContext(workspace_id, user_id | None, method: Literal["jwt","api_key"])`
- `CreateApiKeyResult(id, name, raw_key, created_at)` — `raw_key` appears only here
- `TokenClaims(user_id, jti, token_type, expires_at, issued_at)` — Python names ↔ JWT claims: `token_type`=`type`, `expires_at`=`exp`, `issued_at`=`iat` (avoiding `type` as a builtin)
- `RegisterUserResult(user_id, workspace_id)` — output of `register`
- `ApiKeyView(id, name, is_active, created_at, last_used_at, expires_at)` — read model for `list` (never hash/raw)

> **Why dataclasses and not Pydantic?** The application layer stays framework-free. Pydantic lives in presentation; that is where schemas ↔ DTOs are mapped.

### Auth exceptions (mechanism, not business) — **decided**
`InvalidTokenError`, `ExpiredTokenError`, `RevokedTokenError` → `src/application/exceptions.py`. They are a mechanism (JWT), not a business rule → they don't belong in `domain`. The full reasoning, the "is there a domain entity?" heuristic, and the 3-layer exception flow are in the *"In-depth clarifications — design decisions"* section.

---

## Infrastructure layer

> **Spec for coding:** this section is detailed enough for you to read it and code it yourself — it gives contracts, signatures, key schemas and **gotchas**, not the full implementation body.

> **The rule above everything — anti-corruption boundary:** every exception/object of an external library (`jwt.*`, `asyncpg.*`, `redis.*`, `sqlalchemy.*`) **is caught inside the adapter** and translated into an application exception or a domain entity. Nothing from `infrastructure/` "leaks" upward. (Full reasoning: the *"In-depth clarifications"* section.)

> **Order within this layer:** `1` config → `2` base/session → `3` models → `4` Alembic upgrade → `5` mappers + repos → `6` security (JWT) → `7` Redis. Each step is tested separately before moving to the next.

### 1. `config.py` — `Settings` (`pydantic-settings`, already in deps)

| Field | Type | Default | Note |
|---|---|---|---|
| `database_url` | `str` | — | **must be** `postgresql+asyncpg://…` — without `+asyncpg` SQLAlchemy tries the sync driver and fails in an async context |
| `redis_url` | `str` | — | e.g. `redis://localhost:6379/0` |
| `jwt_secret` | `SecretStr` | — | pass it to PyJWT with `.get_secret_value()`; `SecretStr` doesn't appear in `repr`/logs |
| `jwt_algorithm` | `str` | `"HS256"` | |
| `access_token_ttl` | `int` | `900` | seconds (15 min) |
| `refresh_token_ttl` | `int` | `604800` | seconds (7 days) |
| `bcrypt_rounds` | `int` | `12` | |
| `rate_limit_login_max` | `int` | `5` | requests per window (per IP) |
| `rate_limit_login_window` | `int` | `60` | seconds |
| `rate_limit_api_max` | `int` | `100` | requests per window (per workspace/key) |
| `rate_limit_api_window` | `int` | `60` | seconds |

- `model_config = SettingsConfigDict(env_file=".env", case_sensitive=False, extra="ignore")`.
- `@lru_cache` over `get_settings() -> Settings` — a single instance (cache clearable in tests with `.cache_clear()`).
- **Gotchas:** split the rate limit into **two `int` fields** (`_max` + `_window`), not a string `"5/60"` — the `RateLimiter.check(key, limit, window_seconds)` port expects two `int`s; `jwt_secret` as `SecretStr`, not `str`; don't forget `+asyncpg`; `.env` in `.gitignore` (verify).

### 2. `database/base.py` + `database/session.py`

- `base.py`: `class Base(DeclarativeBase): pass` — a single `metadata` where all three models are registered.
- `session.py`:
  - `engine = create_async_engine(settings.database_url, pool_pre_ping=True)` — module-level **singleton**. `pool_pre_ping=True` validates the connection before use (avoids "stale connection").
  - `async_session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)`.
  - **`expire_on_commit=False` is mandatory:** otherwise after `commit()` SQLAlchemy "expires" the attributes, and the next read of an attribute sneakily attempts a reload (lazy) → in async this raises **`MissingGreenlet`** (implicit I/O outside `await`). Besides, we map to a domain entity before returning — we don't need a refresh.
  - One session **per request** (created in the DI `get_db_session`, does `yield`, then `commit`/`rollback` + `close`).

### 3. `database/models/` — three SQLAlchemy 2.0 models (`Mapped` / `mapped_column`)

**`UserModel` (`__tablename__ = "users"`)**

| Column | Type | Constraints |
|---|---|---|
| `id` | `Mapped[UUID]` `mapped_column(Uuid, primary_key=True)` | PK |
| `email` | `Mapped[str]` `String` | `unique=True, index=True` |
| `password_hash` | `Mapped[str]` `String` | |
| `is_active` | `Mapped[bool]` | `default=True` |
| `last_login_at` | `Mapped[datetime \| None]` `DateTime(timezone=True)` | `nullable=True` |
| `created_at` | `Mapped[datetime]` `DateTime(timezone=True)` | |

**`WorkspaceModel` (`"workspaces"`)**

| Column | Type | Constraints |
|---|---|---|
| `id` | `Mapped[UUID]` `Uuid` | PK |
| `name` | `Mapped[str]` `String` | |
| `owner_id` | `Mapped[UUID]` `mapped_column(Uuid, ForeignKey("users.id"))` | FK |
| `created_at` | `Mapped[datetime]` `DateTime(timezone=True)` | |

**`ApiKeyModel` (`"api_keys"`)**

| Column | Type | Constraints |
|---|---|---|
| `id` | `Mapped[UUID]` `Uuid` | PK |
| `workspace_id` | `Mapped[UUID]` `mapped_column(Uuid, ForeignKey("workspaces.id"), index=True)` | FK, `index=True` — erd.md §5: every workspace-scoped table is indexed on `(workspace_id)` |
| `key_hash` | `Mapped[str]` `String` | `unique=True, index=True` **(critical — the auth path)** |
| `name` | `Mapped[str]` `String` | |
| `is_active` | `Mapped[bool]` | `default=True` |
| `last_used_at` | `Mapped[datetime \| None]` `DateTime(timezone=True)` | `nullable=True` |
| `expires_at` | `Mapped[datetime \| None]` `DateTime(timezone=True)` | `nullable=True` |
| `created_at` | `Mapped[datetime]` `DateTime(timezone=True)` | |

- **Gotchas:** `from sqlalchemy import Uuid` (Postgres-native UUID, not a string); `DateTime(timezone=True)` → `timestamptz` — the domain uses **aware** `datetime.now(UTC)`, **don't mix aware/naive**; `key_hash` **absolutely** `index=True` (every API key auth does `get_by_hash`); `workspace_id` with `index=True` — Postgres doesn't index FKs automatically, and `get_by_workspace_id` needs it; the models must import `Base` from `base.py` so they share the same `metadata`.

### 4. Alembic (async)

1. `alembic init -t async alembic` — the `-t async` template generates an `env.py` ready for async (`connection.run_sync(do_run_migrations)`).
2. In `env.py`: import `Base` + **all three models** (so `Base.metadata` is populated — otherwise `--autogenerate` yields an **empty** migration); `target_metadata = Base.metadata`; set the URL from `Settings` (`config.set_main_option("sqlalchemy.url", get_settings().database_url)`).
3. `alembic revision --autogenerate -m "auth tables"` → **read** the migration → `alembic upgrade head`.
- **Gotchas:** forgetting the model imports → empty migration; keep `+asyncpg` in the URL; always review autogenerate (it misses server defaults and some constraint/index changes).

### 5. Mappers + `database/repositories/`

- For every entity: `to_domain(model) -> Entity` / `to_model(entity) -> Model` (in the repo's file or a `mappers.py`). The VO is translated exactly here: `Email(m.email)` ↔ `u.email.value`.
- Every repo: `__init__(self, session: AsyncSession)`.

| Method | Implementation (sketch) | Note |
|---|---|---|
| `save(entity)` | `await session.merge(to_model(entity))` | **`merge`, not `add`**: with Approach A we build a fresh *detached* `Model` every time → `add` fails on an existing PK. `merge` = upsert (SELECT + INSERT/UPDATE) |
| `get_by_id(id)` | `await session.get(Model, id)` → `to_domain` or `None` | direct lookup by PK |
| `get_by_email(email)` | `select(UserModel).where(UserModel.email == email.value)` → `await session.scalar(stmt)` | `.value` (compare against a `str` column, not the VO) |
| `get_by_hash(key_hash)` | `select(ApiKeyModel).where(ApiKeyModel.key_hash == key_hash)` → `scalar` | the critical auth path |
| `get_by_owner(owner_id)` | `select(WorkspaceModel).where(... == owner_id)` → `scalar` | |
| `get_by_workspace_id(ws_id)` | `select(ApiKeyModel).where(... == ws_id)` → `(await session.scalars(stmt)).all()` | list of domain entities |

- **The critical transaction rule:** repos **never** call `commit()` — only the **request boundary** (DI) commits once. Repos may call `flush()` if they need state within the same request, but with Approach A we set all fields in the domain (`id=uuid4`, `created_at=now`) → `flush` is rarely needed.
- **The atomicity of `register`** comes from **a single session** shared between `UserRepository` + `WorkspaceRepository` + **one commit** at the end: if saving the workspace fails, the whole transaction rolls back → no user is left without a workspace.
- Repos **return domain entities, never `Model`** (the Model doesn't leave `infrastructure/`).

### 6. Security adapters (`infrastructure/security/`)

**`bcrypt_password_hasher.py` → `BcryptPasswordHasher(PasswordHasher)` (exists):** truncation to 72 bytes **identically** in `hash` and `verify` (a bcrypt limit, not domain → login stays correct). bcrypt is **sync + CPU-blocking** (~200–300ms at `rounds=12`) → it blocks the event loop per call; acceptable for now, later `asyncio.to_thread`. The port is sync on purpose.

**`jwt_token_service.py` → `JwtTokenService(TokenService)`** (PyJWT, HS256):
- `create_access(user_id)`: `now = datetime.now(UTC)`; claims `{"sub": str(user_id), "jti": str(uuid4()), "type": "access", "iat": now, "exp": now + timedelta(seconds=access_token_ttl)}`; `return jwt.encode(claims, secret, algorithm="HS256")`.
- `create_refresh(user_id)`: the same but `"type": "refresh"`, `exp = now + refresh_token_ttl`; **capture the `jti`** you put in the claims and return it → `return token, jti` (don't generate two `jti`s).
- `decode(token)`:
  ```
  try:
      payload = jwt.decode(token, secret, algorithms=["HS256"])
  except jwt.ExpiredSignatureError as e:   # BEFORE InvalidTokenError!
      raise ExpiredTokenError() from e
  except jwt.InvalidTokenError as e:       # base: signature / format / claims
      raise InvalidTokenError() from e
  ```
  then `TokenClaims(user_id=UUID(payload["sub"]), jti=payload["jti"], token_type=payload["type"], expires_at=datetime.fromtimestamp(payload["exp"], UTC), issued_at=datetime.fromtimestamp(payload["iat"], UTC))`.
- **Gotchas:**
  - **`sub` MUST be `str`** — PyJWT ≥ 2.10 rejects a non-string `sub` → `str(user_id)` at encode, `UUID(payload["sub"])` at decode.
  - **`except` ordering:** `jwt.ExpiredSignatureError` is a **subclass** of `jwt.InvalidTokenError` → catch Expired **first**, otherwise the base swallows it.
  - `exp`/`iat` come back as **int Unix timestamps** → `datetime.fromtimestamp(ts, UTC)`.
  - **`type` is not verified inside `decode`** — `decode` does signature + `exp` (PyJWT itself) and returns `token_type` in the claims; the `== "refresh"` check is done by the **use case** (`AuthUseCases.refresh`). (Matches the existing code.)
  - Don't let `jwt.*` escape upward (anti-corruption).

### 7. Redis adapters (`infrastructure/cache/`)

**`redis_client.py`:** `redis_client = redis.asyncio.Redis.from_url(settings.redis_url, decode_responses=True)` — **singleton**. `decode_responses=True` → returns `str` not `bytes` (consistency in comparisons).

**`redis_refresh_token_store.py` → `RedisRefreshTokenStore(RefreshTokenStore)`** — key schema: primary `refresh:{jti}` → `str(user_id)` with TTL; secondary set `user_refresh:{user_id}` → `{jti…}` (for `revoke_all`).

| Method | Sketch | Note |
|---|---|---|
| `store(jti, user_id, expires_at)` | `ttl = int((expires_at - now(UTC)).total_seconds())`; if `ttl <= 0` return; `await client.set(f"refresh:{jti}", str(user_id), ex=ttl)`; `await client.sadd(f"user_refresh:{user_id}", jti)` | optionally `expire` on the set so it doesn't grow unbounded |
| `exists(jti)` | `return await client.exists(f"refresh:{jti}") == 1` | |
| `revoke(jti)` | `uid = await client.get(f"refresh:{jti}")`; `await client.delete(f"refresh:{jti}")`; if `uid`: `await client.srem(f"user_refresh:{uid}", jti)` | |
| `revoke_all_for_user(user_id)` | `jtis = await client.smembers(f"user_refresh:{user_id}")`; pipeline: `delete` every `refresh:{jti}` + `delete` the set | reuse detection / "logout everywhere" |

**`redis_rate_limiter.py` → `RedisRateLimiter(RateLimiter)`** — fixed-window. The caller builds the `key` (e.g. `login:{ip}`, `api:{workspace_id}`). The adapter's prefix is `rate:` → the final keys are `rate:login:{ip}` / `rate:api:{workspace_id}` (Redis key schema per erd.md §5):
- `check(key, limit, window_seconds)`:
  - `rk = f"rate:{key}"`; `count = await client.incr(rk)`; if `count == 1`: `await client.expire(rk, window_seconds)`; `ttl = await client.ttl(rk)`;
  - `return RateLimitResult(allowed = count <= limit, remaining = max(0, limit - count), retry_after = max(ttl, 0))`.
- **Gotchas:**
  - **`INCR`→`EXPIRE` race:** if the process crashes between the two, the key remains **without a TTL** → a stuck counter. Atomic solution: a Lua script (INCR+EXPIRE together) or `SET rk 0 EX window NX` before INCR. (Known limitation + upgrade.)
  - **Burst at the window edge:** up to **2× limit** around the window transition (5 at 0:59 + 5 at 1:01). Acceptable for now; sliding-window-log / token-bucket solves it.
  - `ttl` can be `-1` (no expire) or `-2` (no key) → `max(ttl, 0)`.
  - `decode_responses=True` → `get`/`smembers` return `str`.

### 8. What gets tested (the infrastructure matrix)

| Component | Unit (no I/O / with fakes) | Integration (real DB/Redis) |
|---|---|---|
| `Settings` | loading from env, defaults, `SecretStr` doesn't appear in `repr` | — |
| `models` + Alembic | — | `upgrade head` creates 3 tables + the indexes (email/key_hash unique, `api_keys.workspace_id`) |
| repos + mappers | `to_domain`/`to_model` round-trip (VO ↔ column) | `save→get_by_*`; the atomicity of `register` (rollback leaves no user without a workspace) |
| `JwtTokenService` | create→decode round-trip; expired→`ExpiredTokenError`; corrupted signature→`InvalidTokenError`; non-`str` `sub` rejected | — |
| `BcryptPasswordHasher` | `hash ≠ plain`; `verify` true/false; > 72B truncated identically | — |
| `RedisRefreshTokenStore` | — | `store→exists→revoke`; TTL expires; `revoke_all` |
| `RedisRateLimiter` | — | `limit+1` → `allowed=False`, `retry_after > 0`; reset after the window |

---

## Presentation layer

### Endpoints
| Method | Path | Auth | Body / Result |
|---|---|---|---|
| POST | `/api/v1/auth/register` | — | `RegisterRequest` → 201 `{user_id, workspace_id}` |
| POST | `/api/v1/auth/login` | — | `LoginRequest` → 200 `TokenResponse` |
| POST | `/api/v1/auth/refresh` | — (refresh token in the body) | → 200 `TokenResponse` |
| POST | `/api/v1/auth/logout` | refresh token | → 204 |
| POST | `/api/v1/api-keys` | Bearer/ApiKey | `CreateApiKeyRequest` → 201 `ApiKeyResponse` (raw once) |
| GET | `/api/v1/api-keys` | Bearer/ApiKey | → 200 `list[ApiKeyListItem]` |
| DELETE | `/api/v1/api-keys/{id}` | Bearer/ApiKey | → 204 |

> Mount the routers with the `/api/v1` prefix (the `api/v1/` folder exists). `/health` stays unversioned.

### Schemas (Pydantic, `presentation/.../schemas/`)
- `RegisterRequest(email: EmailStr, password: str [min/max], workspace_name: str)`
- `LoginRequest(email: EmailStr, password: str)`
- `TokenResponse(access_token, refresh_token, token_type, expires_in)`
- `RefreshRequest(refresh_token: str)`
- `CreateApiKeyRequest(name: str, expires_at: datetime | None)`

> **Note:** `expires_at` currently has no path to the DB — `ApiKeyUseCases.create` (implemented) takes only `(workspace_id, name)`. When the router gets built, extend the method with the parameter `expires_at: datetime | None = None` and pass it to the `ApiKey` entity (the field exists on the entity; erd.md §5 foresees the `api_keys.expires_at` column).

- `ApiKeyResponse(id, name, raw_key, created_at)` — **raw_key only here**
- `ApiKeyListItem(id, name, is_active, last_used_at, created_at)` — no hash/raw
- `ErrorResponse(detail: str, code: str)`

### Dependencies / DI (`presentation/dependencies/`)
- `get_settings()` — cached
- `get_db_session()` — yields an async session (one per request)
- `get_redis()` — the Redis client
- Providers that build repos + Use Cases (inject the session into the repos)
- `get_current_workspace(authorization: str) -> AuthContext`:
  1. Parse the scheme: `Bearer` → JWT path; `ApiKey` → hash path
  2. JWT: `TokenService.decode` → `user_id` → resolve the workspace
  3. ApiKey: `sha256` → `get_by_hash` → `validate()` → `record_usage()` → workspace_id
  4. Return `AuthContext`; otherwise `401`

### Exception → HTTP (central handlers, `main.py` / `presentation`)
| Exception | HTTP |
|---|---|
| `InvalidEmailError`, `WeakPasswordError` | 422 |
| `UserAlreadyExistsError` | 409 |
| `InvalidCredentialsError`, `Invalid/Expired/RevokedTokenError`, `ApiKeyInactive/ExpiredError` | 401 |
| `UserInactiveError` | 403 |
| Rate limit exceeded | 429 + `Retry-After` |

> Keep the routers clean: raise exceptions in the use cases (domain/application), translate them into HTTP in a single place.

---

## In-depth clarifications — design decisions

Both of these decisions are the same principle applied twice: the **dependency rule** — the domain remains ignorant of mechanisms (JWT) and frameworks (SQLAlchemy).

### A) Where exceptions live — domain vs application

**The principle.** The domain is the innermost and purest layer. It holds only **business rules**, truths independent of technology. The key question:

> Is a "token" a **business** concept or an **implementation mechanism**?

- `InvalidCredentialsError`, `UserAlreadyExistsError`, `UserInactiveError` → true regardless of whether you use JWT, sessions, OAuth or magic links → **business → domain**.
- `InvalidTokenError`, `ExpiredTokenError`, `RevokedTokenError` → exist only because you chose JWT + a refresh store; if you switched to session tokens they would lose their meaning → **mechanism → application**.

**The clean heuristic:** *Does a domain entity exist for this thing?*

| Thing | Domain entity? | Errors go to |
|---|---|---|
| `ApiKey` | Yes — you have an `ApiKey` entity with `validate()` | **domain** (which is why `ApiKeyExpiredError` rightly lives there) |
| Token (JWT) | No — there is no `Token` entity, it is a signed string | **application** |

This explains why `ApiKeyExpiredError`/`ApiKeyInactiveError` in `domain_exceptions.py` are correct, while `ExpiredTokenError` is not — the API key is a first-class citizen in your model, the token is not.

**The flow of exceptions through the 3 layers** (libraries do NOT leak upward):

```
infrastructure: PyJWT raises  jwt.ExpiredSignatureError
        │  the adapter TRANSLATES it here (anti-corruption)
        ▼
application:    ExpiredTokenError        ← the TokenService port knows this one
        │
        ▼
presentation:   exception handler → HTTP 401
```

`JwtTokenService` (infrastructure) catches `jwt.*` and raises application exceptions. The use cases **never** see `jwt.*` — otherwise PyJWT would "leak" into the whole codebase and you couldn't swap the library without touching many files.

**Trade-off:**

| Separate (chosen) | A single file |
|---|---|
| Domain 100% pure; swap JWT without touching the domain | Fewer files, simpler imports |
| Self-documenting layering | Loses the conceptual boundary |

**The decision:** mechanism → `application/exceptions.py`; business → `domain`. So you have **three** kinds of exceptions in three places:
1. **Libraries** (`jwt.*`, `asyncpg.*`) — caught at the infrastructure boundary, never leak upward.
2. **Application / mechanism** (`InvalidTokenError`, `ExpiredTokenError`, `RevokedTokenError`).
3. **Domain / business** (`InvalidCredentialsError`, `UserAlreadyExistsError`, ...).

Presentation translates all three into HTTP statuses.

### B) ORM mapping — Approach A: separate models + mappers (chosen)

**The tension.** Your entities are **pure dataclasses** with behavior, zero framework imports (the README's promise). But SQLAlchemy needs tables/columns to persist. How do you join them without polluting the domain?

**Approach A — two classes per concept:** `User` (domain, pure) and `UserModel` (SQLAlchemy). The repo translates between them. Illustrative sketch (you write the code):

```
# infrastructure/.../user_model.py
class UserModel(Base):
    __tablename__ = "users"
    id:    Mapped[UUID] = mapped_column(primary_key=True)
    email: Mapped[str]  = mapped_column(unique=True)
    ...

# the mappers (in the repo)
def to_domain(m: UserModel) -> User:
    return User(id=m.id, email=Email(m.email), password_hash=m.password_hash, ...)

def to_model(u: User) -> UserModel:
    return UserModel(id=u.id, email=u.email.value, ...)
```

**Key point:** `Email(m.email)` ↔ `u.email.value` — the mapper is the natural place where **value objects** are flattened into a column and reconstructed. Since you use VOs (`Email`, `EndpointURL`), you need this translation anyway — which is why A fits your project.

| Pro | Con |
|---|---|
| Domain 100% pure; change the schema without touching the domain | Boilerplate: 2 classes + 2 functions/entity |
| Explicit, easy to debug + mypy | You keep them in sync by hand (forget a field → bug) |

**Approach B — imperative mapping (`registry.map_imperatively`), for later:** keeps only the domain dataclass; you declare the mapping outside, in infrastructure:

```
# domain/entities/user.py — stays pure, untouched
# infrastructure/.../mapping.py
user_table = Table("users", reg.metadata, Column("id", ...), Column("email", ...))
reg.map_imperatively(User, user_table)
```

| Pro | Con |
|---|---|
| ONE class; no mappers, no duplication | SQLAlchemy instruments the dataclass at runtime — surprising magic |
| Domain stays pure | Friction with `frozen`, `default_factory`, typing; **VOs** want `composite()` — fiddly |

**Approach C — declarative directly on the domain: rejected.** `class User(DeclarativeBase)` is less code, but the domain imports SQLAlchemy → it breaks the architecture you chose. Many real projects do it pragmatically; for a learning project aimed at purity, it defeats the exercise.

**The ergonomics of `save()`:** with A, `save()` creates a fresh `UserModel` every time → use `session.merge()` or a manual insert/update check. With B, SQLAlchemy tracks changes itself (identity map) → a natural `save`, but it works with session-bound objects.

**The decision: Approach A** — because the goal is Clean Arch purity, you use value objects (they need translation anyway), and it is explicit/pedagogical with no runtime "magic". Keep **B** in your pocket as the elegant option for when you're comfortable (it avoids boilerplate at scale).

---

### C) Architectural style: Hexagonal + DDD (not Clean Arch in its pure form)

Three related but distinct concepts:

- **Hexagonal (Ports & Adapters)** — Cockburn. The **macro** shape: the core isolated from I/O. Driven ports (`application/ports/`) are implemented by adapters (`infrastructure/`). This is our "skeleton".
- **DDD** — Evans. The internal **modeling**: entities, value objects, aggregates, repositories, **Domain Services** (domain logic without I/O) and **Application Services** (orchestration). This is our "flesh".
- **Clean Architecture** — Martin. A generalization of Hexagonal with the *Dependency Rule* + the **Use Case/Interactor** layer (one class per action).

**What we are:** **Hexagonal + DDD tactical.** We share the *Dependency Rule* (which Clean has in common with Hexagonal/Onion) and keep the **Use Case** layer as the entry point for every business action — but grouped **per resource** (one class with multiple methods: `AuthUseCases`, `ApiKeyUseCases`), not one Interactor per action as Clean Arch does in its pure form. So we are a "cousin" of Clean Arch, not identical to it.

**The orchestration & "service" taxonomy (don't confuse them):**

| Type | Folder | Work | Example |
|---|---|---|---|
| **Use Case** | `application/use_cases/` | Orchestrates **one** business action (entry point): load→call domain→save; calls ports+repos directly | `AuthUseCases`, `ApiKeyUseCases` |
| **Application Service** | `application/services/` | Orchestration **shared across ≥2 different use cases** | *(none in Phase 2)* |
| **Domain Service** | `domain/services/` | Domain logic across entities, **no I/O** | `ApiKeyGenerator` |
| **Port** (≠ service) | `application/ports/` | Interface for a technical tool (impl in infra) | `PasswordHasher`, `TokenService` |

**The decision tree — where does a piece of logic go?**
1. Belongs to **one** entity/VO? → a method on that entity/VO (`user.ensure_active()`, `api_key.revoke()`).
2. **Pure, I/O-free** domain logic outside a single entity? → **`domain/services/`** (`ApiKeyGenerator`).
3. **Orchestration** touching ports/repos, **one** action? → a method in **`use_cases/`**.
4. The same orchestration reused by **≥2 different use cases**? → **`application/services/`**. Sharing only among methods of the **same** use case stays a **private method** (`_issue_token_pair`), not an Application Service.

**The golden rule:** the use case (and the Application Service) **conducts**, it does not **decide**. Whenever you see an `if` with a business rule inside them → it has ended up in the wrong place; move it to the entity/VO/Domain Service.

## Security — notes (read them, they're the core of the phase)

1. **Passwords ≠ API keys.** Passwords → **bcrypt** (slow, salted, adaptive). API keys → **SHA-256** (fast, deterministic for lookup; no salt needed because they are 32B random). Don't mix them up.
2. **Raw secrets once.** The password is never stored plain; the raw API key is returned only at creation. After that only the hash exists.
3. **Prefix on API keys** (`hf_live_…`) → identification + secret scanning on GitHub.
4. **Minimal JWT.** Claims: `sub, jti, type, exp, iat`. Validate signature + `exp` + `type`. Short access, long refresh.
5. **Refresh rotation + reuse detection.** Every refresh burns the old jti; an unknown jti = a theft signal → `revoke_all_for_user`.
6. **Don't allow user enumeration.** Login/register return a **generic** error (`InvalidCredentialsError`) and similar timing; don't say "email doesn't exist".
7. **Timing-safe compares** for the API key hashes (`hmac.compare_digest`).
8. **Rate limiting** especially on `/auth/login` + `/auth/register` (per IP) against brute-force; return `429 + Retry-After`.
9. **Secrets from env** (pydantic-settings). `JWT_SECRET` never in git. Add `.env` to `.gitignore` (verify).
10. **HTTPS in prod** (out of scope for now, but don't send tokens over http in prod).

---

## Folder structure (Phase 2 additions)

```
src/
├── domain/
│   ├── entities/
│   │   └── user.py                         # ★ User + Email + Password (inline VOs, like endpoint.py)
│   ├── exceptions/
│   │   └── domain_exceptions.py            # + auth business errors
│   ├── services/                          # ★ Domain Services (domain logic, no I/O)
│   │   └── api_key_generator.py            # ★ stdlib: secrets + hashlib → (raw, key_hash)
│   └── repositories/
│       ├── user_repository.py              # ★
│       ├── workspace_repository.py         # ★
│       └── api_key_repository.py           # ★
├── application/
│   ├── exceptions.py                       # ★ token mechanism errors
│   ├── dtos/
│   │   └── auth_dtos.py                     # TokenClaims, RateLimitResult, TokenPair, ...
│   ├── ports/                              # ★ TOOL interfaces (bcrypt/JWT/Redis)
│   │   ├── password_hasher.py              # port (bcrypt)
│   │   ├── token_service.py                # port (JWT)
│   │   ├── rate_limiter.py                 # port (Redis)
│   │   └── refresh_token_store.py          # port (Redis, not domain!)
│   ├── use_cases/                          # ★ Use Cases (orchestration, grouped per resource)
│   │   ├── auth_use_cases.py               # ★ AuthUseCases: register/authenticate/refresh/logout
│   │   └── api_key_use_cases.py            # ★ ApiKeyUseCases: create/revoke/list
│   └── services/                          # Application Services — none in Phase 2; only the empty placeholder signature_service.py (HMAC, Phase 3)
├── infrastructure/
│   ├── config.py                           # Settings
│   ├── database/
│   │   ├── base.py
│   │   ├── session.py
│   │   ├── models/{user,workspace,api_key}_model.py
│   │   └── repositories/sqlalchemy_*_repository.py
│   ├── security/
│   │   ├── bcrypt_password_hasher.py
│   │   └── jwt_token_service.py
│   └── cache/
│       ├── redis_client.py
│       ├── redis_rate_limiter.py
│       └── redis_refresh_token_store.py
├── presentation/
│   ├── api/v1/routers/{auth,api_keys}.py
│   ├── api/v1/schemas/{auth,api_key}_schemas.py
│   └── dependencies/{db,redis,auth,providers}.py
alembic/
├── env.py
└── versions/0001_auth_tables.py
tests/
├── conftest.py
├── unit/
└── integration/
```

---

## Testing plan

### Unit (no DB, fake repos/services)
- `Email` VO: valid/invalid → `InvalidEmailError`
- `User`: `record_login`, `ensure_active` (active/inactive)
- `BcryptPasswordHasher`: hash≠plain, `verify(plain, hash)==True`, `verify(wrong)==False`
- `JwtTokenService`: create→decode round-trip; expired token→`ExpiredTokenError`; altered signature→`InvalidTokenError` (the `type` check is NOT done in `decode` — it is tested in the use case)
- `ApiKeyGenerator`: raw≠hash, deterministic hash, prefix present
- Use Cases with fake repos: `AuthUseCases.register` (duplicate→409), `AuthUseCases.authenticate` (wrong→generic 401), `AuthUseCases.refresh` (revoked jti→401; access token instead of refresh→`InvalidTokenError`); `ApiKeyUseCases.revoke` (another workspace→`ApiKeyNotFoundError`)

### Integration (real DB + Redis, `httpx.AsyncClient`)
The full end-to-end scenario:
```
register → login → (access token) → POST /api-keys → (raw key)
        → GET /something with ApiKey → 200
        → refresh → (new tokens) → refresh with the old one → 401
        → logout → refresh → 401
        → 6 wrong logins → 429
```
- **Isolation:** a transaction per test with rollback (or a disposable schema/DB via docker-compose / testcontainers).
- **Fixtures (`conftest.py`):** `engine`, `db_session`, `redis`, `client` (with `app.dependency_overrides` to inject the test session + a Redis test DB).
- `pytest-asyncio` + `httpx` are already in dev deps.

---

## Dependencies to add

> ✔ **Already added** to `pyproject.toml`: `pyjwt>=2.13`, `bcrypt>=5.0`, `email-validator>=2.3` — the commands below remain for reference only.

**Runtime** (`[project.dependencies]`):
```
pyjwt>=2.9            # JWT
bcrypt>=4.2           # password hashing
email-validator>=2.2  # for EmailStr (or pydantic[email])
```
`sqlalchemy`, `asyncpg`, `alembic`, `redis`, `pydantic-settings` already exist.

**Dev** (`[dependency-groups].dev`): `pytest`, `pytest-asyncio`, `httpx` exist. (Optional: `testcontainers[postgres]` for a disposable DB.)

> Commands: `uv add pyjwt bcrypt email-validator` and `uv add --dev testcontainers` (optional).

---

## Out of scope (don't add these now)

- Email verification / confirm-email flow
- Password reset (forgot password)
- OAuth / social login
- Roles & permissions (RBAC) — deep multi-tenancy comes in Phase 6
- Real API versioning — Phase 6 (for now only the `/api/v1` prefix)

---

## Recommended implementation order

1. `User` entity + `Email` VO + exceptions (domain pure, easy to test)
2. Repo interfaces (domain)
3. `Settings` + DB session + SQLAlchemy models + first Alembic migration
4. SQLAlchemy repo impl + mappers → test against a real DB
5. `PasswordHasher` (bcrypt) + `AuthUseCases.register` + the `/auth/register` router
6. `TokenService` (PyJWT) + `RedisRefreshTokenStore` + `AuthUseCases.authenticate` + `/auth/login`
7. `AuthUseCases.refresh` + `AuthUseCases.logout` + `/auth/refresh` `/auth/logout`
8. `ApiKeyGenerator` (Domain Service) + `ApiKeyUseCases` (create/revoke/list) + the `/api-keys` router
9. `get_current_workspace` dependency (Bearer + ApiKey) → protect `/api-keys`
10. `RedisRateLimiter` + wiring on `/auth/*`
11. Central exception handlers
12. End-to-end integration tests

> Every step is testable on its own — don't move to the next one without a green test.

---

## What we learn

- JWT lifecycle: access vs refresh, rotation, reuse detection
- Password hashing with bcrypt vs hashing API keys with SHA-256 (why they differ)
- Ports & Adapters (dependency inversion): `PasswordHasher`/`TokenService` as interfaces
- SQLAlchemy async + Alembic migrations + ORM↔domain mapping
- Rate limiting with Redis (fixed-window) + a refresh token store with TTL
- Practical protections: user enumeration, timing attacks, secret handling
- Integration testing with a real DB + FastAPI dependency overrides
