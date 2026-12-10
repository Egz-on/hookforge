# HookForge on Ubuntu 24.04

This is the small-server deployment for `/opt/apps/hookforge`, run as `egz`.
It is independent of `Taskfile.yml`, `.env`, and `docker/docker-compose.yml`.
No task edits Nginx, cloudflared, SSH, UFW, Tailscale, or system services.

```text
Browser / webhook client → Cloudflare Tunnel → host Nginx
  → 127.0.0.1:3000 Next.js → app:8000 FastAPI → PostgreSQL / Redis
                                             Celery worker / Beat
```

Next handles `/api/session/*` authentication itself and proxies `/api/v1/*`
and `/ws/deliveries` to FastAPI. PostgreSQL, Redis, Mailpit, and the API have
**no host ports**. The frontend is the only published service, on loopback.

## Prerequisites

- Ubuntu 24.04 amd64, Docker Engine and Compose **2.20+** (2.40.3 supported).
- Git, Python 3.10+ (Ubuntu's 3.12 works), and [Task v3](https://taskfile.dev/installation/).
- Working Nginx, cloudflared, and SSH deploy-key access already configured.
- `egz` owns the checkout and can run `docker info` without sudo. Docker-group
  membership grants root-equivalent control; do not give it to untrusted users.
- About 4 GB RAM, working swap, and at least 5 GiB free before builds; allow
  considerably more for images, retained databases, and backups.

Check before beginning:

```bash
cd /opt/apps/hookforge
docker info
docker compose version
task --version
python3 --version
free -h
swapon --show
df -h /opt/apps/hookforge
git status --short
git remote -v
git ls-remote origin HEAD
```

For this server the intended SSH remote is:

```bash
git remote set-url origin git@github-hookforge:Egz-on/hookforge.git
```

This uses the existing `github-hookforge` SSH host alias and deploy key. Do not
replace the key or disable host-key verification. For a fresh checkout, clone
that URL into `/opt/apps/hookforge` as `egz` after the administrator prepares
the directory. No GitHub Actions runner or inbound SSH from GitHub is needed.

## First deployment

```bash
cd /opt/apps/hookforge
task -t Taskfile.deploy.yml setup
```

`setup` creates private `.deploy/` and `backups/` directories, checks Docker
and Compose, and validates the configuration without printing secrets. On a
new installation it creates `.env.prod` with random database and signing
secrets, mode `0600`. **An existing `.env.prod` is never rewritten or filled in**;
its existing `DB_PASSWORD` and `AUTH_SECRET_KEY` are preserved byte for byte.
Missing non-secret keys use `.env.prod.example` defaults. Missing or weak
secrets cause an error that requires manual review, never automatic rotation.

Edit `.env.prod` with an editor. Do not copy the example over your server file.
Its format is one `KEY=value` per line, optionally quoted; no shell expansion
or multiline values. Single-quote literal `$`, `#`, or space-containing values.
Do not `source` the file. Unsupported keys and duplicate assignments are rejected.
Task's helper uses this file's values even if a developer's shell exports other
database credentials. Use the Taskfile instead of ad hoc Compose invocations.

```bash
chmod 600 .env.prod
task -t Taskfile.deploy.yml setup
task -t Taskfile.deploy.yml build
task -t Taskfile.deploy.yml up
task -t Taskfile.deploy.yml status
curl -i http://127.0.0.1:3000/api/v1/auth/me
```

The unauthenticated API request should return **401 JSON**, not a Next 404 or
HTML login page. `up` starts the datastores, stops application writers, makes
a backup, runs Alembic, starts the services, and waits for health checks. The
initial backup is of the empty database. Every subsequent `up` also backs up
and runs idempotent migrations, including after configuration-only changes.

## Environment and memory

`.env.prod.example` lists supported overrides. The Compose file explicitly
wires the existing Pydantic settings; a dotenv file is never baked into images.

| Setting | Purpose |
| --- | --- |
| `DB_PASSWORD`, `AUTH_SECRET_KEY` | Required strong secrets; preserve on every update |
| `DB_NAME`, `DB_USER` | Initial PostgreSQL database/user; defaults match the application |
| `DB_POOL_SIZE=2`, `DB_MAX_OVERFLOW=2` | Small pools per API/worker process |
| `APP_ORIGIN` | Runtime HTTPS origin for CSRF and Secure session cookies |
| `APP_PUBLIC_BASE_URL` | Same runtime origin for email invitation links |
| `FRONTEND_PORT=3000` | Loopback host port; update the Nginx upstream if changed |
| `NEXT_PUBLIC_SITE_URL` | Optional stable SEO origin; **build time**, not a Quick Tunnel URL |
| `COMPOSE_PROFILES=test-mail` | Internal test inbox; empty disables Mailpit on new starts |
| `SMTP_*` | Existing SMTP settings, described below |
| `CELERY_CONCURRENCY=1` | One prefork child, prefetch 1, bounded recycling |
| `NODE_BUILD_OPTIONS`, `HOOKFORGE_BUILD_CPUS` | 1536 MiB JS heap and one build worker |
| `DEPLOY_BRANCH=main` | Branch `update` is permitted to deploy |
| `SENTRY_DSN` | Optional error reporting; empty disables it |

Production fixes `DEBUG=false`, `ENVIRONMENT=production`, Redis DB 0 for
sessions/rate limits and DB 1 for Celery, and blocks private webhook targets.
It does not accept `DATABASE_URL` or broker overrides that could accidentally
point at a development service. JWT, rate limits, Celery timing, SMTP, security,
and request-limit overrides are documented in the example. Keep refresh TTL
at its default unless also reviewing the frontend cookie lifetime.

Default runtime memory caps total roughly **2.4 GiB**, excluding the temporary
256 MiB migration job and the host. PostgreSQL uses 128 MiB shared buffers,
4 MiB work memory and 40 maximum connections. Redis has AOF persistence and
`noeviction`: a full broker fails explicitly instead of silently dropping jobs
or sessions. Investigate memory/full-disk errors; don't change it to eviction.
The API uses one Uvicorn process. Beat has a single instance and an ephemeral
schedule file; durable delivery/retry state lives in PostgreSQL.

Builds run sequentially but container runtime limits **do not limit BuildKit**.
Keep swap enabled, monitor `free -h` and `docker stats`, and avoid unrelated
builds. On an OOM, use a maintenance window (`down`, `build`, `up`), reduce the
build heap only if the build fits, or build matching amd64 images on a larger
machine. Do not prune volumes to recover disk. Image tags include the Git SHA;
keep prior images until rollback is no longer needed. Base images use version
tags, so rebuilding later may pick up upstream patches; archive image IDs or
pin digests if byte-identical rebuilds are required.

## Nginx: explicit administrator installation

Review `deploy/production/nginx.conf`. It deliberately adds a **loopback-only
8080 listener**, preserving the already working port-80/default site. The
tunnel still follows Cloudflare → Nginx → Next → FastAPI. Do not enable it if
8080 is already in use; select another unused loopback port in both places.

```bash
sudo nginx -t
sudo ss -ltnp
# Save the current configuration in a root-only directory before editing.
sudo install -d -m 700 /root/hookforge-nginx-backup
sudo cp -a /etc/nginx /root/hookforge-nginx-backup/nginx-before-hookforge
# Run install only after reviewing the file and checking for an existing site.
sudo install -m 644 deploy/production/nginx.conf /etc/nginx/sites-available/hookforge
sudo ln -s /etc/nginx/sites-available/hookforge /etc/nginx/sites-enabled/hookforge
sudo nginx -t && sudo systemctl reload nginx
curl -i http://127.0.0.1:8080/api/v1/auth/me
```

If `nginx -t` fails, fix or unlink only the new site's symlink and recheck; do
not reload invalid configuration. Existing sites remain active until reload.
To reuse port 80 instead, an administrator must reconcile the existing default
server explicitly, preserve other virtual hosts, and restrict trusted proxy
headers to the loopback cloudflared hop. Do not simply add a second default
server or expose the trusted loopback configuration on all interfaces.

The supplied site overwrites forwarded client chains, preserves the public
scheme/host, upgrades WebSockets, disables response buffering, and allows a
300-second upstream read timeout. Next's ordinary API rewrite timeout is
30 seconds and the authentication BFF's timeout is 10 seconds. The WebSocket
stream sends a heartbeat every 20 seconds. Metrics/readiness are private.
Request query strings, cookie/authorization headers, and invitation tokens
are excluded from access logs; sensitive URL paths also suppress Nginx request
error logs. Uvicorn WS handshake logging is suppressed and Next proxy errors
are scrubbed because `/ws/deliveries?token=...` carries a bearer credential.

Only the local tunnel/proxy and trusted Docker containers belong in this
network trust boundary. Don't expose port 3000, attach unrelated containers
to these networks, or enable public Docker API access. Preserve UFW, SSH and
Tailscale policies; no router port forwarding is necessary for the tunnel.

## Cloudflare Quick Tunnel

In a persistent SSH/tmux session, start a new test tunnel to the new Nginx
listener; leave any existing system cloudflared service intact:

```bash
cloudflared tunnel --url http://127.0.0.1:8080
```

Copy its printed `https://....trycloudflare.com` origin into **both**
`APP_ORIGIN` and `APP_PUBLIC_BASE_URL` in `.env.prod`, without a trailing slash:

```bash
task -t Taskfile.deploy.yml restart
task -t Taskfile.deploy.yml status
```

No rebuild is needed. Keep `NEXT_PUBLIC_API_BASE_URL` empty (fixed in Compose)
and leave `NEXT_PUBLIC_SITE_URL` empty for temporary tunnels. The image embeds
only `http://app:8000`, its stable internal API address. Temporary deployments
use placeholder SEO metadata; set the permanent SEO origin and rebuild when
you have a domain. Changing a tunnel hostname means updating both runtime
origins and recreating services again. Old cookies and invitation URLs belong
to the old hostname; sign in again and issue new invitations where necessary.

Quick Tunnels are for testing: no uptime guarantee, a 200 in-flight request
limit, no SSE, and a new hostname on restart. HookForge uses WebSockets for its
live board, rather than SSE. See [Cloudflare's Quick Tunnel documentation](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).

Verify in a real browser on the HTTPS URL:

1. Register a test account, log out, log in, refresh the page, then log out again.
2. Confirm `hf_rt` is HttpOnly, Secure, SameSite=Lax, scoped to `/api/session`.
3. Confirm real `/api/v1/*` calls return application JSON and the delivery
   WebSocket upgrades with status 101. No MSW fixture responses should appear.
4. Create an endpoint to a public HTTPS receiver you control and send an event;
   confirm a real Celery delivery and live-board update. No private/LAN targets.
5. Check email in the test inbox or confirm real SMTP delivery after configuration.

An existing browser service worker from earlier development on the **same
origin** should be unregistered in browser developer tools before verification.
The deployed browser build has MSW disabled and the server sets `HF_MOCK_API=0`.

## Test email and production SMTP

The default Mailpit profile is a **test sink**, not email delivery. It has no
published SMTP/UI ports, no external network, and keeps at most 100 messages
in memory. A local administrator can inspect its JSON API without exposing it:

```bash
docker compose --env-file .env.prod -f compose.prod.yml --profile test-mail \
  exec -T app /app/.venv/bin/python -c \
  "import urllib.request; print(urllib.request.urlopen('http://mailpit:8025/api/v1/messages').read().decode())"
```

Mail contents can contain invitation capabilities; don't share that output.
For real mail, set `COMPOSE_PROFILES=` and configure `SMTP_HOST`, `SMTP_PORT=587`,
`SMTP_USE_TLS=true`, credentials and a verified `SMTP_FROM_ADDR`. The current
adapter supports STARTTLS, not implicit TLS on port 465. Re-run `setup` and
`restart`. Stop the old test sink explicitly if it was already running:

```bash
docker compose --env-file .env.prod -f compose.prod.yml --profile test-mail stop mailpit
```

## Update, operations, and failure recovery

```bash
task -t Taskfile.deploy.yml update
task -t Taskfile.deploy.yml logs       # Ctrl-C exits log following
task -t Taskfile.deploy.yml status
task -t Taskfile.deploy.yml restart    # recreates apps, applies runtime env changes
task -t Taskfile.deploy.yml migrate    # backs up/migrates; leaves apps stopped
task -t Taskfile.deploy.yml up
task -t Taskfile.deploy.yml down       # preserves named volumes and host backups
```

`update` requires a clean working tree (including untracked files), the
configured branch, the expected GitHub SSH remote, and fast-forward history.
It fetches one branch, refuses local-ahead/diverged history, makes an online
backup, fast-forwards without reset/stash/clean, and builds sequentially while
the old app is still serving. At cutover it validates Pydantic settings, stops
all application writers, makes a second consistent backup, recreates/runs the
migration job, starts the new apps, and checks health. The second backup includes
writes received during the build. This is a maintenance-window deployment,
not zero downtime. It never replaces existing stateful containers implicitly.

Migration failure leaves the application services stopped. Failed readiness
also stops the new applications; it never silently reports success or rolls
back a schema. `.deploy/success.json`, `previous.json`, `attempt.json`, and
`update.json` record revisions and backup paths without secrets. All mutating
tasks share a lock; don't bypass it with concurrent raw Compose commands.
After a failed build/update, Git may already be at the new revision: correct
the problem and run `build`, then `up`. An unchanged `update` is a no-op.

Docker restart policies recover running services after a host restart; a
deliberately stopped service stays stopped. Compose's migration dependency
guards ordinary startup, while the Taskfile always replaces the prior completed
job. Use tasks for cutovers: direct `docker compose restart` skips migrations
and environment changes. `migrate` also requires built images for the current
revision and leaves services stopped intentionally.

Changing `DB_PASSWORD` in dotenv does **not** change a password already stored
in a PostgreSQL volume. Rotate deliberately with a reviewed database procedure,
then align configuration. Likewise, database/Redis image or memory changes
require a separately planned stateful-service recreation after backup; app
updates use `--no-recreate` for those services.

## Backup and restore

```bash
task -t Taskfile.deploy.yml backup
ls -lh backups
task -t Taskfile.deploy.yml restore BACKUP=backups/hookforge-YYYYMMDDTHHMMSSZ-id.dump
```

Backups are PostgreSQL 16 custom-format archives, atomically finalized only
after `pg_dump` and a `pg_restore --list` check succeed. Modes are `0600` in a
`0700` directory. Metadata records the checkout and last successful deployment.
An online dump is transactionally consistent but does not include later writes.
Archive-list validation is not proof of recoverability: practice restores in
an isolated deployment. Check free space and copy backups **off this disk** to
encrypted, access-controlled storage. No task prunes backups automatically;
choose a retention policy after verifying the off-host copies.

Restore prompts for the exact phrase `RESTORE hookforge_db` (or your configured
database name); noninteractive invocations are refused. It stops applications,
backs up the current DB, restores into a fresh staging database in one
transaction, verifies the Alembic table, then switches the database names.
The previous database is retained as `hf_before_restore_*`, not deleted.
Only after the switch are Redis DBs 0/1 cleared: all users sign in again and
pending deliveries are reconstructed from database retry state. The prompt
explicitly includes these effects. Services remain stopped for operator review.

Restore needs space for the current database, restored database, and dump.
Retained/staging databases consume disk until an administrator reviews and
removes them manually. A failure before the swap keeps the original DB; inspect
the staged DB and task output. A failure during the swap or Redis cleanup
leaves `.deploy/restore-pending.json`, which blocks `up`. Inspect the named
databases with `psql -d postgres` and the marker; re-enable connections on the
original database if it remains disabled (`ALTER DATABASE hookforge_db WITH
ALLOW_CONNECTIONS true;`), then rerun the confirmed restore. Never remove the
marker merely to bypass recovery.

The dump does **not** back up Redis, external webhook receivers, `.env.prod`,
SSH keys, Nginx, or Cloudflare credentials. Preserve secrets separately using
encrypted storage. Restoring old delivery state may replay webhooks already
sent; receivers must be idempotent. Test inbox contents are disposable.

## Rollback limits

A Git/image rollback does not reverse database migrations. Read the migration
and its downgrade before deciding; there is no automatic `alembic downgrade`.
For a schema-compatible failure, use `.deploy/previous.json` to select the
previous revision/images, create a temporary rollback branch from that commit
without discarding local edits, then `build` and `up`. `update` deliberately
refuses that branch until you return to the intended deployment branch.

For an incompatible/irreversible migration, stop apps, select compatible code,
restore its pre-migration backup, and run `up` only when that code's Alembic
head matches the restored schema. This loses writes after the backup and may
replay external deliveries. Keep the deploy automation available when choosing
an older revision; revisions before these files were introduced need a reviewed
manual recovery plan. An application-only rollback against a newer schema can
fail even when both Docker images build successfully.

## Permanent domain

Once a domain is available, configure a named Cloudflare Tunnel using the
existing installation and route its hostname to `http://127.0.0.1:8080`.
Review the [named tunnel setup](https://developers.cloudflare.com/tunnel/get-started/)
before changing system cloudflared configuration. Keep a final ingress rule
returning 404. Set both runtime origins to the permanent HTTPS origin, set
`NEXT_PUBLIC_SITE_URL` to the same stable origin, then `build` and `restart`.
Validate cookies, real API traffic, WebSockets, SMTP, and cache rules again.
Do not cache authentication or authenticated API responses in Cloudflare.

## Troubleshooting

- **403 on login:** both origin values must exactly match the browser origin;
  recreate services after edits, and preserve Nginx forwarded HTTPS headers.
- **404/HTML for `/api/v1/*`:** rebuild using this Compose file's frontend build
  args. A generic standalone image does not opt into these rewrites.
- **502:** inspect API readiness, DB/Redis health and migration exit status;
  check the Next `HOOKFORGE_API_URL` internal address.
- **No live board:** verify 101 and 20-second heartbeats, proxy Upgrade headers,
  the backend's `websockets` dependency, and use the current public hostname.
- **Worker unhealthy:** inspect broker memory and logs. With concurrency 1 a
  blocked job may delay inspect replies; do not declare it healthy by removing
  the check. Beat's check proves a live scheduler process, not successful work.
- **OOM or disk pressure:** inspect `docker stats`, `free -h`, `df -h`, kernel
  logs and Docker disk usage. Back up first; never use `down -v` or volume prune.
- **Git refusal:** review local changes/branch/history explicitly. No task will
  stash, hard-reset, force-pull, delete volumes, or discard local secrets.
- **Port 80 still shows default Nginx:** the supplied HookForge site is on
  loopback 8080; point this Quick Tunnel at that port.

Local regression checks: `python3 -m unittest discover -s tests/deployment -v`,
`task -t Taskfile.deploy.yml --list`, and the normal frontend type/unit checks.
Container health proves the internal stack, not public DNS/TLS, email delivery,
or external webhook behavior. Complete the browser/delivery checks above on the
actual server before declaring a successful production deployment.
