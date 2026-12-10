#!/usr/bin/env python3
"""Production Taskfile implementation. Python 3 stdlib only; never source dotenv.

All subprocess arguments are arrays. Compose output containing environment values
is captured, never printed. A host flock serializes every mutating operation.
"""

from __future__ import annotations

import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess
import sys
from datetime import datetime, timezone
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[2]
APPLICATIONS = ["frontend", "beat", "worker", "app"]
COMMANDS = [
    "setup",
    "build",
    "up",
    "down",
    "restart",
    "logs",
    "status",
    "migrate",
    "update",
    "backup",
    "restore",
]


class DeployError(Exception):
    pass


def read_env(path: Path) -> dict[str, str]:
    """Small, literal dotenv dialect: no expansion, multiline values or execution."""
    result = {}
    for number, raw in enumerate(path.read_text().splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        match = re.fullmatch(r"(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)", line)
        if not match:
            raise DeployError(f"Invalid assignment in {path.name}, line {number}.")
        key, value = match.groups()
        if key in result:
            raise DeployError(f"Duplicate {key} in {path.name}; keep one assignment.")
        if value.startswith(("'", '"')):
            quote = value[0]
            end = value.find(quote, 1)
            if end < 0 or (
                value[end + 1 :].strip()
                and not value[end + 1 :].strip().startswith("#")
            ):
                raise DeployError(f"Invalid quoted {key}; use a single-line literal.")
            value = value[1:end]
        else:
            value = re.split(r"\s+#", value, maxsplit=1)[0].strip()
        if any(c in value for c in ("\x00", "\r", "\n")):
            raise DeployError(f"Invalid control character in {key}.")
        result[key] = value
    return result


def private_directory(path: Path) -> None:
    if path.is_symlink():
        raise DeployError(f"Refusing symlink: {path.name}")
    path.mkdir(mode=0o700, exist_ok=True)
    path.chmod(0o700)


def prepare_env(root: Path) -> None:
    path = root / ".env.prod"
    if path.is_symlink():
        raise DeployError(".env.prod must be a regular file, not a symlink.")
    if not path.exists():
        template = (root / ".env.prod.example").read_text()
        template = template.replace(
            "DB_PASSWORD=GENERATE_ON_FIRST_SETUP",
            "DB_PASSWORD=" + secrets.token_hex(32),
        )
        template = template.replace(
            "AUTH_SECRET_KEY=GENERATE_ON_FIRST_SETUP",
            "AUTH_SECRET_KEY=" + secrets.token_hex(48),
        )
        # Exclusive creation, restrictive permissions from the first byte.
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as handle:
            handle.write(template)
        print("Created .env.prod with generated secrets.")
    else:
        print("Preserving existing .env.prod contents and secrets.")
    path.chmod(0o600)


def load_config(root: Path) -> dict[str, str]:
    path = root / ".env.prod"
    if path.is_symlink() or not path.is_file():
        raise DeployError("Missing regular .env.prod; run setup first.")
    if stat.S_IMODE(path.stat().st_mode) & 0o077:
        raise DeployError(".env.prod is readable by others; run chmod 600 .env.prod.")
    defaults = read_env(root / ".env.prod.example")
    values = read_env(path)
    unknown = values.keys() - defaults.keys()
    if unknown:
        raise DeployError("Unsupported .env.prod keys: " + ", ".join(sorted(unknown)))
    config = defaults | values
    for key in ("DB_PASSWORD", "AUTH_SECRET_KEY"):
        value = values.get(key, "")
        if (
            len(value) < 32
            or len(set(value)) < 10
            or any(
                word in value.lower()
                for word in ("generate_on", "change-me", "dev-only", "example")
            )
        ):
            raise DeployError(
                f"{key} must be an existing strong random secret (32+ characters). "
                "It was NOT changed. Review .env.prod manually."
            )
    for key in ("DB_NAME", "DB_USER"):
        if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]{0,39}", config[key]):
            raise DeployError(
                f"{key} must be a simple SQL identifier (up to 40 characters)."
            )
    if config["DB_NAME"] in ("postgres", "template0", "template1"):
        raise DeployError("DB_NAME must be a dedicated application database.")
    for key in ("APP_ORIGIN", "APP_PUBLIC_BASE_URL", "NEXT_PUBLIC_SITE_URL"):
        value = config[key]
        if not value and key != "APP_PUBLIC_BASE_URL":
            continue
        url = urlsplit(value)
        local = url.hostname in ("localhost", "127.0.0.1", "::1")
        if (
            not url.hostname
            or url.username
            or url.password
            or url.query
            or url.fragment
            or url.path not in ("", "/")
            or value.endswith("/")
            or (url.scheme != "https" and not (local and url.scheme == "http"))
        ):
            raise DeployError(
                f"{key} must be an HTTPS origin without a trailing slash "
                "(HTTP is allowed only on loopback)."
            )
    if config["APP_ORIGIN"] and config["APP_ORIGIN"] != config["APP_PUBLIC_BASE_URL"]:
        raise DeployError("APP_ORIGIN and APP_PUBLIC_BASE_URL must match.")
    if config["COMPOSE_PROFILES"] not in ("", "test-mail"):
        raise DeployError("COMPOSE_PROFILES must be empty or test-mail.")
    test_mail = config["COMPOSE_PROFILES"] == "test-mail"
    if test_mail and (
        config["SMTP_HOST"] != "mailpit"
        or config["SMTP_PORT"] != "1025"
        or config["SMTP_USERNAME"]
        or config["SMTP_PASSWORD"]
        or config["SMTP_USE_TLS"].lower() != "false"
    ):
        raise DeployError(
            "test-mail requires Mailpit:1025, no credentials, and TLS=false."
        )
    if not test_mail and (
        config["SMTP_HOST"] in ("mailpit", "localhost", "")
        or config["SMTP_USE_TLS"].lower() != "true"
    ):
        raise DeployError(
            "Real email requires an SMTP host and SMTP_USE_TLS=true (STARTTLS)."
        )
    for key, low, high in (
        ("FRONTEND_PORT", 1024, 65535),
        ("CELERY_CONCURRENCY", 1, 2),
        ("HOOKFORGE_BUILD_CPUS", 1, 2),
    ):
        if not config[key].isdigit() or not low <= int(config[key]) <= high:
            raise DeployError(
                f"{key} must be between {low} and {high} for this deployment."
            )
    if config["LOGGING_LEVEL"] not in ("INFO", "WARNING", "ERROR", "CRITICAL"):
        raise DeployError("Production LOGGING_LEVEL must be INFO or higher.")
    return config


class Deployment:
    def __init__(self, root: Path = ROOT):
        self.root = root
        self.config = load_config(root)
        self.state = root / ".deploy"
        self.backups = root / "backups"
        # Do not inherit development variables or ambient Compose switches.
        self.env = {
            key: value
            for key, value in os.environ.items()
            if not key.startswith(("COMPOSE_", "DEPLOY_"))
        }
        self.env.update(self.config)
        self.env.update(
            COMPOSE_PROJECT_NAME="hookforge-prod", COMPOSE_PARALLEL_LIMIT="1"
        )
        self.revision = self.git("rev-parse", "HEAD").strip()
        self.env["DEPLOY_IMAGE_TAG"] = self.revision[:12]

    def run(
        self, args: list[str], *, capture: bool = False, check: bool = True, **kwargs
    ):
        result = subprocess.run(
            args,
            cwd=self.root,
            env=self.env,
            check=False,
            capture_output=capture,
            **kwargs,
        )
        if check and result.returncode:
            # Never echo command output captured from config (it contains secrets).
            raise DeployError(
                f"{args[0]} failed (exit {result.returncode}). "
                "Inspect service logs and the last successful deployment before retrying."
            )
        return result

    def git(self, *args: str, check: bool = True) -> str:
        return self.run(["git", *args], capture=True, check=check).stdout.decode()

    def compose(self, *args: str, **kwargs):
        return self.run(
            [
                "docker",
                "compose",
                "--project-name",
                "hookforge-prod",
                "--env-file",
                str(self.root / ".env.prod"),
                "-f",
                str(self.root / "compose.prod.yml"),
                *args,
            ],
            **kwargs,
        )

    def check(self, *, daemon: bool = True) -> None:
        version = self.run(
            ["docker", "compose", "version", "--short"], capture=True
        ).stdout.decode()
        match = re.search(r"(\d+)\.(\d+)", version)
        if not match or tuple(map(int, match.groups())) < (2, 20):
            raise DeployError(
                "Docker Compose >= 2.20 is required (server 2.40.3 is supported)."
            )
        tracked = self.git("ls-files", "--", ".env.prod").strip()
        if tracked:
            raise DeployError(
                ".env.prod is tracked by Git. Remove it from the index and rotate exposed secrets."
            )
        if self.run(["git", "check-ignore", "-q", ".env.prod"], check=False).returncode:
            raise DeployError(".env.prod must be ignored by Git before deployment.")
        self.compose("config", "--quiet", capture=True)
        if daemon:
            result = self.run(
                ["docker", "info", "--format", "{{.OSType}}"], capture=True, check=False
            )
            if result.returncode or result.stdout.strip() != b"linux":
                raise DeployError(
                    "A Linux Docker daemon must be running and accessible to this user."
                )

    def stamp(self, name: str, data: dict) -> None:
        target = self.state / name
        temporary = self.state / (name + ".tmp")
        temporary.write_text(json.dumps(data, indent=2) + "\n")
        temporary.chmod(0o600)
        temporary.replace(target)

    def data_up(self) -> None:
        services = ["db", "redis"]
        if self.config["COMPOSE_PROFILES"] == "test-mail":
            services.append("mailpit")
        # Existing datastores must remain usable during registry outages. Pull
        # only for services without containers, never for a routine backup.
        missing = [
            service
            for service in services
            if not self.compose(
                "ps", "--all", "--quiet", service, capture=True
            ).stdout.strip()
        ]
        if missing:
            self.compose("pull", *missing)
        # Stateful services aren't implicitly replaced by an application update.
        self.compose(
            "up",
            "-d",
            "--pull",
            "never",
            "--no-recreate",
            "--wait",
            "--wait-timeout",
            "120",
            *services,
        )

    def build(self) -> None:
        if shutil.disk_usage(self.root).free < 5 * 1024**3:
            raise DeployError(
                "At least 5 GiB free disk space is required before a build."
            )
        print("Building backend, then frontend (one build at a time).", flush=True)
        self.compose("build", "app")
        self.compose("build", "frontend")
        self.stamp(
            "build.json",
            {"revision": self.revision, "image_tag": self.env["DEPLOY_IMAGE_TAG"]},
        )

    def require_images(self) -> None:
        for image in ("hookforge-backend", "hookforge-frontend"):
            result = self.run(
                [
                    "docker",
                    "image",
                    "inspect",
                    "--format",
                    "{{.Id}}",
                    f"{image}:{self.env['DEPLOY_IMAGE_TAG']}",
                ],
                capture=True,
                check=False,
            )
            if result.returncode:
                raise DeployError(
                    "Images for this revision are missing. Run build first."
                )
        # Check Pydantic before taking down a working application. Values in a
        # ValidationError may contain secrets, so print only a fixed error.
        self.compose(
            "run",
            "--rm",
            "--no-deps",
            "-T",
            "migrate",
            "/app/.venv/bin/python",
            "-c",
            "from infrastructure.config.settings import Settings\n"
            "try:\n Settings()\nexcept Exception:\n"
            " print('Invalid application settings; review .env.prod'); raise SystemExit(1)",
        )

    def stop_apps(self) -> None:
        print(
            "Stopping frontend, scheduler, worker and API; waiting for graceful shutdown.",
            flush=True,
        )
        self.compose("stop", "--timeout", "90", *APPLICATIONS)

    def backup(self) -> Path:
        private_directory(self.backups)
        name = (
            datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
            + "-"
            + secrets.token_hex(3)
        )
        target = self.backups / f"hookforge-{name}.dump"
        partial = target.with_suffix(".partial")
        print("Creating PostgreSQL backup (custom format).", flush=True)
        try:
            with partial.open("xb") as handle:
                partial.chmod(0o600)
                self.compose(
                    "exec",
                    "-T",
                    "db",
                    "pg_dump",
                    "-U",
                    self.config["DB_USER"],
                    "-d",
                    self.config["DB_NAME"],
                    "--format=custom",
                    "--no-owner",
                    "--no-privileges",
                    stdout=handle,
                )
            self.validate_backup(partial)
            partial.replace(target)
        except BaseException:
            partial.unlink(missing_ok=True)
            raise
        target.with_suffix(".json").write_text(
            json.dumps(
                {
                    "revision": self.revision,
                    "database": self.config["DB_NAME"],
                    "created_utc": datetime.now(timezone.utc).isoformat(),
                    "last_deployment": self.read_state("success.json"),
                },
                indent=2,
            )
            + "\n"
        )
        target.with_suffix(".json").chmod(0o600)
        print(f"Backup: {target}", flush=True)
        return target

    def validate_backup(self, path: Path) -> None:
        # Unbuffered: pg_restore inherits the descriptor's OS offset. A buffered
        # read/seek can leave that offset at EOF while Python reports position 0.
        with path.open("rb", buffering=0) as handle:
            if handle.read(5) != b"PGDMP":
                raise DeployError("Not a PostgreSQL custom-format archive.")
            handle.seek(0)
            # --list is a structural check, NOT a substitute for a restore drill.
            self.compose(
                "exec",
                "-T",
                "db",
                "pg_restore",
                "--list",
                stdin=handle,
                stdout=subprocess.DEVNULL,
            )

    def migrate_stopped(self) -> Path:
        if (self.state / "restore-pending.json").exists():
            raise DeployError(
                "An interrupted restore requires recovery before migrations."
            )
        self.require_images()
        self.data_up()
        self.stop_apps()
        backup = self.backup()
        self.stamp(
            "attempt.json",
            {"revision": self.revision, "backup": str(backup), "phase": "migration"},
        )
        # Remove any old successful job; it must never satisfy the new gate.
        self.compose("rm", "-f", "migrate")
        self.compose(
            "up",
            "--no-deps",
            "--no-build",
            "--force-recreate",
            "--abort-on-container-exit",
            "--exit-code-from",
            "migrate",
            "migrate",
        )
        self.stamp(
            "attempt.json",
            {"revision": self.revision, "backup": str(backup), "phase": "migrated"},
        )
        return backup

    def up(self) -> None:
        if (self.state / "restore-pending.json").exists():
            raise DeployError(
                "An interrupted restore requires recovery. Rerun restore before starting services."
            )
        backup = self.migrate_stopped()
        try:
            # The synchronous migration above is the gate. --no-deps prevents
            # Compose from restarting the one-shot a second time during --wait.
            self.compose(
                "up",
                "-d",
                "--no-deps",
                "--no-build",
                "--wait",
                "--wait-timeout",
                "180",
                "app",
                "worker",
                "beat",
                "frontend",
            )
            self.verify_health()
        except BaseException:
            self.stop_apps()
            raise
        previous = self.read_state("success.json")
        if previous:
            self.stamp("previous.json", previous)
        self.stamp(
            "success.json",
            {
                "revision": self.revision,
                "image_tag": self.env["DEPLOY_IMAGE_TAG"],
                "backup": str(backup),
                "completed_utc": datetime.now(timezone.utc).isoformat(),
            },
        )
        (self.state / "attempt.json").unlink(missing_ok=True)
        print(
            "Production containers are healthy; verify the public URL and a real login next."
        )

    def verify_health(self) -> None:
        # Also check existing stateful services, not just the four from up --wait.
        output = self.compose(
            "ps", "--all", "--format", "json", capture=True
        ).stdout.decode()
        # Compose releases use either a JSON array or one JSON object per line.
        rows = (
            json.loads(output)
            if output.lstrip().startswith("[")
            else [json.loads(line) for line in output.splitlines() if line.strip()]
        )
        if isinstance(rows, dict):
            rows = [rows]
        by_service = {row["Service"]: row for row in rows}
        required = ["db", "redis", "app", "worker", "beat", "frontend"]
        if self.config["COMPOSE_PROFILES"] == "test-mail":
            required.append("mailpit")
        for service in required:
            row = by_service.get(service, {})
            if row.get("State") != "running" or row.get("Health") != "healthy":
                raise DeployError(f"Service {service} is not healthy.")

    def read_state(self, name: str) -> dict | None:
        path = self.state / name
        return json.loads(path.read_text()) if path.exists() else None

    def update(self) -> None:
        if (self.state / "restore-pending.json").exists():
            raise DeployError("Recover the interrupted restore before updating code.")
        branch = self.config["DEPLOY_BRANCH"]
        if self.run(
            ["git", "check-ref-format", "--branch", branch], capture=True, check=False
        ).returncode:
            raise DeployError("Invalid DEPLOY_BRANCH.")
        if (
            self.git("symbolic-ref", "--quiet", "--short", "HEAD", check=False).strip()
            != branch
        ):
            raise DeployError(
                f"update requires branch {branch}; detached or other branches are refused."
            )
        if self.git("status", "--porcelain", "--untracked-files=all").strip():
            raise DeployError(
                "Working tree is dirty. Commit or move local changes; nothing was discarded."
            )
        remote = self.git("remote", "get-url", "origin").strip()
        if remote not in (
            "git@github-hookforge:Egz-on/hookforge.git",
            "git@github.com:Egz-on/hookforge.git",
        ):
            raise DeployError(
                "origin must be the HookForge GitHub SSH remote (github-hookforge alias supported)."
            )
        print(
            f"Fetching origin/{branch} using the configured SSH deploy key.", flush=True
        )
        # A failed/non-fast-forward remote update is surfaced; no forced refspec.
        self.run(
            [
                "git",
                "fetch",
                "--no-tags",
                "origin",
                f"refs/heads/{branch}:refs/remotes/origin/{branch}",
            ]
        )
        target = self.git("rev-parse", f"refs/remotes/origin/{branch}").strip()
        if self.run(
            ["git", "merge-base", "--is-ancestor", self.revision, target], check=False
        ).returncode:
            raise DeployError(
                "Local history is ahead of or diverged from origin; manual review required."
            )
        if target == self.revision:
            print(
                "Already at the intended revision. Use build then up to retry a failed deployment."
            )
            return
        self.data_up()
        self.backup()  # Before Git/build; the stopped-writer backup follows at cutover.
        self.stamp(
            "update.json",
            {"previous_revision": self.revision, "target_revision": target},
        )
        self.run(["git", "merge", "--ff-only", target])
        # Reload the new revision's defaults and Compose configuration.
        self.__init__(self.root)
        self.check()
        self.build()
        self.up()

    def restore(self, path: Path) -> None:
        if path.is_symlink() or not path.is_file():
            raise DeployError("BACKUP must name a regular local .dump file.")
        if not sys.stdin.isatty():
            raise DeployError(
                "Restore requires an interactive terminal and explicit confirmation."
            )
        database = self.config["DB_NAME"]
        print(
            f"Restore {path} over {database}. Application services will stop.\n"
            "Current PostgreSQL data is backed up and retained in a renamed database.\n"
            "Redis sessions and queued jobs will be cleared after the database swap."
        )
        if (
            input(f"Type RESTORE {database} to continue: ").strip()
            != f"RESTORE {database}"
        ):
            raise DeployError("Restore cancelled; no data changed.")
        self.data_up()
        self.validate_backup(path)
        self.stop_apps()
        self.backup()
        suffix = datetime.now(timezone.utc).strftime(
            "%Y%m%d%H%M%S"
        ) + secrets.token_hex(2)
        staged, retained = "hf_restore_" + suffix, "hf_before_restore_" + suffix
        user = self.config["DB_USER"]
        # Restore fully before touching the existing DB. On failure the staged
        # DB remains for inspection; neither volumes nor databases are deleted.
        self.compose(
            "exec", "-T", "db", "createdb", "-U", user, "--template=template0", staged
        )
        with path.open("rb") as handle:
            self.compose(
                "exec",
                "-T",
                "db",
                "pg_restore",
                "-U",
                user,
                "-d",
                staged,
                "--exit-on-error",
                "--single-transaction",
                "--no-owner",
                "--no-privileges",
                stdin=handle,
            )
        self.compose(
            "exec",
            "-T",
            "db",
            "psql",
            "-U",
            user,
            "-d",
            staged,
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            "SELECT version_num FROM alembic_version",
            stdout=subprocess.DEVNULL,
        )
        self.stamp(
            "restore-pending.json",
            {"staged": staged, "retained": retained, "backup": str(path)},
        )
        self.compose("rm", "-f", "migrate")
        # Identifiers were allowlisted in load_config; generated names are safe.
        self.compose(
            "exec",
            "-T",
            "db",
            "psql",
            "-U",
            user,
            "-d",
            "postgres",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            f'ALTER DATABASE "{database}" WITH ALLOW_CONNECTIONS false;',
        )
        self.compose(
            "exec",
            "-T",
            "db",
            "psql",
            "-U",
            user,
            "-d",
            "postgres",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '{database}';",
            stdout=subprocess.DEVNULL,
        )
        self.compose(
            "exec",
            "-T",
            "db",
            "psql",
            "-U",
            user,
            "-d",
            "postgres",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            f'BEGIN; ALTER DATABASE "{database}" RENAME TO "{retained}"; '
            f'ALTER DATABASE "{staged}" RENAME TO "{database}"; COMMIT;',
        )
        for number in ("0", "1"):
            self.compose("exec", "-T", "redis", "redis-cli", "-n", number, "FLUSHDB")
        (self.state / "restore-pending.json").unlink()
        self.stamp("restore.json", {"backup": str(path), "retained_database": retained})
        print(
            f"Restored. Prior database retained as {retained}. Services remain stopped.\n"
            "Select compatible code/images, then run up. Every user must log in again."
        )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=COMMANDS)
    args = parser.parse_args()
    os.umask(0o077)
    os.chdir(ROOT)
    for binary in ("docker", "git"):
        if not shutil.which(binary):
            raise DeployError(f"Missing prerequisite: {binary}")
    private_directory(ROOT / ".deploy")
    with (ROOT / ".deploy" / "deploy.lock").open("a") as lock:
        if args.command not in ("logs", "status"):
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise DeployError(
                    "Another deployment operation holds the lock. Wait for it to finish."
                ) from None
        if args.command == "setup":
            prepare_env(ROOT)
            private_directory(ROOT / "backups")
        deployment = Deployment()
        deployment.check()
        if args.command == "setup":
            print(
                "Prerequisites and Compose configuration validated. No system configuration changed."
            )
            if deployment.config["COMPOSE_PROFILES"] == "test-mail":
                print(
                    "Email mode: internal Mailpit test inbox; no real email delivery."
                )
            if not deployment.config["APP_ORIGIN"]:
                print(
                    "Set APP_ORIGIN and APP_PUBLIC_BASE_URL before public HTTPS testing."
                )
        elif args.command == "build":
            deployment.build()
        elif args.command in ("up", "restart"):
            deployment.up()
        elif args.command == "migrate":
            deployment.migrate_stopped()
            print(
                "Migration complete. Application services remain stopped; run up when ready."
            )
        elif args.command == "down":
            deployment.compose("down", "--timeout", "90")
        elif args.command == "logs":
            deployment.compose("logs", "--follow", "--tail", "100")
        elif args.command == "status":
            deployment.compose("ps", "--all")
            for name in ("success.json", "attempt.json", "restore-pending.json"):
                print(f"{name}: {json.dumps(deployment.read_state(name))}")
        elif args.command == "update":
            deployment.update()
        elif args.command == "backup":
            deployment.data_up()
            deployment.backup()
        elif args.command == "restore":
            value = os.environ.get("HOOKFORGE_BACKUP", "")
            if not value:
                raise DeployError(
                    "Usage: task -t Taskfile.deploy.yml restore BACKUP=backups/<file>.dump"
                )
            deployment.restore(Path(value).absolute())
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (DeployError, OSError, ValueError) as exc:
        print(f"Deployment stopped: {exc}", file=sys.stderr)
        print(
            "No automatic rollback was attempted. Check status/logs and docs/deployment-ubuntu.md.",
            file=sys.stderr,
        )
        sys.exit(1)
    except KeyboardInterrupt:
        print(
            "Interrupted. Check status before retrying; a migration may need recovery.",
            file=sys.stderr,
        )
        sys.exit(130)
