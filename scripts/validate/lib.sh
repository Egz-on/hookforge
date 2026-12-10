#!/usr/bin/env bash
# Shared helpers for scripts/validate/*.sh (sourced, not executed).
#
# Guarantees every suite relies on:
#   * no suite reads .env or targets a persistent database: DB/Redis/broker settings are cleared
#     and only disposable containers (label hookforge.validate=disposable, name prefix hf-val-)
#     are created, with random ports and credentials, and removed on exit;
#   * Node-based checks run in containers with the CI toolchain (lockfile drift safety);
#   * each step's full output goes to a log file; failures print the tail and the log path.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUN_ID="hf-val-$(date +%s)-$$"
LOG_DIR="${HOOKFORGE_VALIDATE_LOGS:-${TMPDIR:-/tmp}/hookforge-validate/$RUN_ID}"
mkdir -p "$LOG_DIR"
RESULTS=()
LAST_RESULT=""
CLEANUP_CMDS=()

say() { printf '%s\n' "$*"; }

step() {
  # step <name> <command...> — run, log, record PASS/FAIL.
  local name="$1"
  shift
  local log="$LOG_DIR/$name.log"
  printf '  %-30s ' "$name"
  if "$@" >"$log" 2>&1; then
    say "PASS"
    LAST_RESULT="PASS"
    RESULTS+=("PASS $name")
  else
    say "FAIL  (log: $log)"
    tail -n 20 "$log" | sed 's/^/      | /'
    LAST_RESULT="FAIL"
    RESULTS+=("FAIL $name")
  fi
}

skip() {
  printf '  %-30s SKIP  (%s)\n' "$1" "$2"
  RESULTS+=("SKIP $1")
}

finish() {
  local failed=0 result
  for result in ${RESULTS[@]+"${RESULTS[@]}"}; do
    [[ $result == FAIL* ]] && failed=1
  done
  say "  logs: $LOG_DIR"
  return $failed
}

on_exit() {
  local cmd
  for cmd in "${CLEANUP_CMDS[@]:-}"; do
    [ -n "$cmd" ] && eval "$cmd" >/dev/null 2>&1
  done
}
trap on_exit EXIT INT TERM

cleanup_later() { CLEANUP_CMDS+=("$1"); }

require_docker() {
  if ! docker info >/dev/null 2>&1; then
    say "Docker is not running: this suite needs disposable containers." >&2
    exit 3
  fi
}

free_port() {
  python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()'
}

random_secret() { python3 -c 'import secrets; print(secrets.token_hex(16))'; }

sanitize_env() {
  # Never inherit connection settings (e.g. from Taskfile's dotenv) — tests get explicit,
  # disposable targets or none at all.
  unset DATABASE_URL DB_HOST DB_PORT DB_NAME DB_USER DB_PASSWORD \
    REDIS_HOST REDIS_PORT REDIS_DB REDIS_PASSWORD CELERY_BROKER_URL ALEMBIC_DATABASE_URL \
    SMTP_HOST SMTP_PORT SMTP_USERNAME SMTP_PASSWORD SENTRY_DSN
  export AUTH_SECRET_KEY="validate-$(random_secret)"
  export OPENSPEC_TELEMETRY=0 DO_NOT_TRACK=1
}

new_volume() {
  # new_volume <suffix> — creates a disposable volume, removed on exit, and sets $VOLUME.
  # (Not `$(...)`: cleanup must be registered in this shell, not in a subshell.)
  VOLUME="$RUN_ID-$1"
  docker volume create --label hookforge.validate=disposable "$VOLUME" >/dev/null
  cleanup_later "docker volume rm -f $VOLUME"
}

node_run() {
  # node_run <image> <workdir-in-repo> <volume-mounts...> -- <command string>
  local image="$1" workdir="$2"
  shift 2
  local mounts=()
  while [ "$1" != "--" ]; do
    mounts+=(-v "$1")
    shift
  done
  shift
  docker run --rm --label hookforge.validate=disposable -e CI=true -e NEXT_TELEMETRY_DISABLED=1 \
    -v "$ROOT:/w" ${mounts[@]+"${mounts[@]}"} -w "/w/$workdir" "$image" sh -c "$*"
}

summary_line() { printf '%s\n' ${RESULTS[@]+"${RESULTS[@]}"}; }
