# Hookforge — Tech Stack

> Every tool has a specific reason for being chosen.

---

## Stack Overview

| Layer | Tool | Why |
|---|---|---|
| **API Framework** | FastAPI | Async, type-safe, OpenAPI auto-gen |
| **Database** | PostgreSQL + SQLAlchemy | Reliable, async support, ORM mature |
| **Migrations** | Alembic | Standard for SQLAlchemy |
| **Cache / Queue** | Redis | In-memory speed, pub/sub, Celery broker |
| **Background Workers** | Celery | Battle-tested, retries, scheduling |
| **Testing** | Pytest + httpx | Async testing, API client |
| **Linting** | Ruff | 10-100x faster than flake8+isort+black |
| **Type Checking** | Mypy | Static type analysis |
| **Containers** | Docker + Compose | Portable, reproducible environments |
| **CI/CD** | GitHub Actions | Free, native GitHub integration |
| **Monitoring** | Prometheus + Grafana | Industry standard, open-source |
| **Error Tracking** | Sentry | Real-time error monitoring |
| **Docs** | MkDocs (Material) | Developer-friendly documentation |
| **Package Manager** | uv | 10-100x faster than pip |

---

## Architecture Pattern

```
Clean Architecture — Dependency Rule

        ┌──────────────────────┐
        │    Presentation      │  ← FastAPI routers, Pydantic schemas
        │                      │
        │  ┌────────────────┐  │
        │  │  Application   │  │  ← Use cases, services
        │  │                │  │
        │  │  ┌──────────┐  │  │
        │  │  │  Domain   │  │  │  ← Entities, value objects, repo interfaces
        │  │  │  (core)   │  │  │     Pure Python — zero framework imports
        │  │  └──────────┘  │  │
        │  └────────────────┘  │
        └──────────────────────┘
                   │
        ┌──────────────────────┐
        │   Infrastructure     │  ← SQLAlchemy, Redis, Celery, HTTP client
        └──────────────────────┘

The rule: Arrows always point from outside → inside.
The Domain knows nothing about FastAPI, SQLAlchemy, or Redis.
```

---

## Frontend (web dashboard)

The Next.js app in `frontend/` — marketing site, docs, and the delivery console.

| Layer | Tool | Why |
|---|---|---|
| **Framework** | Next.js 16 + React 19 | App Router, server components, BFF route handlers |
| **Language** | TypeScript 5 | Static types end-to-end, client generated from `openapi.json` |
| **Styling** | Tailwind CSS v4 | Utility-first, design tokens as CSS variables |
| **UI primitives** | Radix UI | Accessible, unstyled behavior primitives |
| **Server state** | TanStack Query v5 | Caching, retries, invalidation |
| **Validation** | Zod v4 | Runtime schema validation at the boundaries |
| **i18n** | next-intl v4 | Typed messages, locale routing |
| **Testing** | Vitest + Testing Library + Playwright + MSW | Unit, component, and e2e coverage against mock fixtures |
| **Component workshop** | Storybook 10 | Components in isolation + a11y checks |

---

## Why not the alternatives?

| Our choice | Alternative | Why not |
|---|---|---|
| FastAPI | Django REST | Django has overhead, is not async-native |
| SQLAlchemy | Django ORM | More flexible, native async support |
| Celery | Dramatiq / ARQ | Bigger ecosystem, better documentation |
| Redis | RabbitMQ | Simpler, does cache + queue + pub/sub |
| Ruff | Flake8 + Black | One tool instead of three, much faster |
| uv | pip | Lock file, speed, modern |
