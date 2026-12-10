#!/usr/bin/env bash
# Integration tests against DISPOSABLE Postgres 16 + Redis 7 containers.
# Refuses to run unless the application's own settings resolve to those containers.
source "$(dirname "$0")/lib.sh"
cd "$ROOT" || exit 2
require_docker
sanitize_env
say "validate:integration (run $RUN_ID)"

PG_PASSWORD="$(random_secret)"
PG_PORT="$(free_port)"
REDIS_PORT="$(free_port)"
PG="$RUN_ID-pg"
REDIS="$RUN_ID-redis"
cleanup_later "docker rm -f $PG $REDIS"

docker run -d --rm --name "$PG" --label hookforge.validate=disposable \
  -e POSTGRES_USER=hookforge -e POSTGRES_PASSWORD="$PG_PASSWORD" -e POSTGRES_DB=hookforge_validate \
  -p "127.0.0.1:$PG_PORT:5432" postgres:16-alpine >/dev/null || exit 3
docker run -d --rm --name "$REDIS" --label hookforge.validate=disposable \
  -p "127.0.0.1:$REDIS_PORT:6379" redis:7-alpine >/dev/null || exit 3
for _ in $(seq 1 60); do
  docker exec "$PG" pg_isready -U hookforge -d hookforge_validate -q 2>/dev/null && break
  sleep 1
done

export DB_HOST=127.0.0.1 DB_PORT="$PG_PORT" DB_USER=hookforge DB_PASSWORD="$PG_PASSWORD" \
  DB_NAME=hookforge_validate DATABASE_URL="" REDIS_HOST=127.0.0.1 REDIS_PORT="$REDIS_PORT" \
  REDIS_PASSWORD="" CELERY_BROKER_URL=""

guard_settings() {
  PYTHONPATH=src uv run python - "$PG_PORT" "$REDIS_PORT" <<'PY'
import sys
from infrastructure.config.settings import CelerySettings, get_settings

pg_port, redis_port = sys.argv[1], sys.argv[2]
s = get_settings()
db_url, redis_url = s.database.url, s.redis.url
problems = []
if f"@127.0.0.1:{pg_port}/" not in db_url:
    problems.append("database does not resolve to the disposable container")
if f"127.0.0.1:{redis_port}" not in redis_url:
    problems.append("redis does not resolve to the disposable container")
if CelerySettings().broker_url:
    problems.append("an explicit CELERY_BROKER_URL is set")
if problems:
    print("REFUSING TO RUN:", "; ".join(problems))
    sys.exit(1)
print(f"settings resolve to disposable targets (postgres :{pg_port}, redis :{redis_port})")
PY
}

step disposable-target-guard guard_settings
if [ "$LAST_RESULT" = "FAIL" ]; then
  say "  integration tests NOT run: settings did not resolve to disposable containers"
  finish
  exit 1
fi
step integration-tests uv run pytest -m integration -q -p no:cacheprovider
finish
