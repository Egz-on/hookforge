# Hookforge — Project Overview

---

## What is Hookforge?

Webhook delivery platform — open-source, self-hosted. Developers integrate it into their projects to send, manage, and monitor webhooks.

A free and open alternative to Svix, Hookdeck, and Convoy.

---

## Business model

```
You (creator)                   Developer (user)
─────────────                   ────────────────
Writes the code            →    Downloads / clones the repo
Publishes on GitHub        →    Deploys it on their VPS
Maintains + updates        →    Pays for their VPS
Accepts contributions      →    Manages their DB
                                Handles their webhooks
                                Pays for their infrastructure
```

**You pay nothing for their work.** Every developer is independent.

### What you pay

| Item | Cost |
|---|---|
| GitHub repo | Free |
| Documentation (GitHub Pages) | Free |
| CI/CD (GitHub Actions) | Free |
| Demo instance (optional) | ~5$/month VPS |

### Future opportunity (optional)

If the project becomes popular, you can add a cloud version (SaaS) that you host and developers pay for. This is entirely optional and much later.

**Hookforge Cloud (SaaS):** documented in [erd.md](erd.md) — Section 6. Includes
`billing_accounts`, `subscriptions`, `plans`, usage metering, and tracking of
billable / active / internal accounts in your AWS. The OSS product remains independent; the commercial layer
is Phase 7+.

**Real examples:**
- Svix → open-source + cloud
- Supabase → open-source + cloud
- Plausible → open-source + cloud

---

## Roadmap — 6 Phases (28 weeks)

| Phase | Weeks | Focus |
|---|---|---|
| **1. Foundation** | 1-3 | Domain, architecture, tooling, CI/CD |
| **2. Auth** | 4-6 | JWT, API keys, rate limiting, tests |
| **3. Webhook Engine** | 7-12 | Dispatch, retries, Celery, Alembic, Docker |
| **4. Dashboard** | 13-17 | WebSockets, analytics, replay, alerting |
| **5. SDK** | 18-22 | Python + JS SDK, documentation, examples |
| **6. Production** | 23-28 | Multi-tenancy, monitoring, Kubernetes, security |

---

## Comparison with ChatGPT Suggested Order

| # | ChatGPT Suggestion | Hookforge Phase | Status |
|---|---|---|---|
| 1 | Monolith + Clean Architecture | Phase 1 | ✅ |
| 2 | Background jobs | Phase 3 (Celery/Redis) | ✅ |
| 3 | Caching | Phase 2 (Redis rate limit) | ✅ |
| 4 | WebSockets | Phase 4 | ✅ |
| 5 | Multi-tenancy | Phase 6 | ✅ |
| 6 | API versioning | Phase 6 | ✅ |
| 7 | SDK generation | Phase 5 | ✅ |
| 8 | Observability | Phase 6 | ✅ |
| 9 | Horizontal scaling | Phase 6 | ✅ |
| 10 | Kubernetes | Phase 6 | ✅ |

**The principle:** Don't get into complexity prematurely. Start with a clean monolith, add layer after layer. This is called **Evolutionary Architecture** — the way senior developers build.

---

## Frontend

The backend roadmap above is mirrored by a web dashboard — the Next.js app in
`frontend/` (marketing site, docs, and the delivery console). Its architecture
and six-phase roadmap live in [frontend/overview.md](frontend/overview.md).

---

## What I learn from this project

| Concept | Where it's learned |
|---|---|
| Clean Architecture + DDD | Phase 1 |
| JWT + API key security | Phase 2 |
| Testing (unit + integration) | Phase 2 |
| Background jobs (Celery) | Phase 3 |
| Cryptographic signing (HMAC) | Phase 3 |
| Database migrations (Alembic) | Phase 3 |
| Docker orchestration | Phase 3 |
| WebSockets | Phase 4 |
| Data aggregation + analytics | Phase 4 |
| SDK design + publishing | Phase 5 |
| Technical documentation | Phase 5 |
| Multi-tenant architecture | Phase 6 |
| Observability (Prometheus, Grafana, Sentry) | Phase 6 |
| Kubernetes deployment | Phase 6 |
| API versioning | Phase 6 |
| Security auditing (OWASP) | Phase 6 |
