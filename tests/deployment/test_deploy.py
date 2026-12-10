"""Deployment failure/safety regressions; stdlib unittest, no running daemon."""

import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "deploy", ROOT / "deploy/production/deploy.py"
)
deploy = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(deploy)


class EnvironmentTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        shutil.copy(ROOT / ".env.prod.example", self.root)
        deploy.prepare_env(self.root)
        self.path = self.root / ".env.prod"

    def test_setup_preserves_existing_file_exactly(self):
        original = self.path.read_bytes()
        deploy.prepare_env(self.root)
        self.assertEqual(self.path.read_bytes(), original)
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        values = deploy.load_config(self.root)
        self.assertGreaterEqual(len(values["AUTH_SECRET_KEY"]), 64)

    def test_existing_two_secret_file_uses_defaults_without_writes(self):
        values = deploy.read_env(self.path)
        contents = (
            "# Existing server file\n"
            + "\n".join(
                f"{key}={values[key]}" for key in ("DB_PASSWORD", "AUTH_SECRET_KEY")
            )
            + "\n"
        )
        self.path.write_text(contents)
        deploy.prepare_env(self.root)
        self.assertEqual(deploy.load_config(self.root)["DB_POOL_SIZE"], "2")
        self.assertEqual(self.path.read_text(), contents)

    def test_missing_secret_fails_without_regeneration(self):
        self.path.write_text("DB_PASSWORD=missing-a-signing-secret\n")
        before = self.path.read_bytes()
        with self.assertRaises(deploy.DeployError):
            deploy.load_config(self.root)
        self.assertEqual(before, self.path.read_bytes())

    def test_literal_values_are_never_executed_or_expanded(self):
        self.path.write_text(
            "SMTP_PASSWORD='$(touch /tmp/should-not-exist) $HOME # literal'\n"
        )
        self.assertEqual(
            deploy.read_env(self.path)["SMTP_PASSWORD"],
            "$(touch /tmp/should-not-exist) $HOME # literal",
        )

    def test_duplicate_unknown_keys_and_symlinks_fail(self):
        original = self.path.read_text()
        for extra in (
            "DB_USER=duplicate\n",
            "DEBUG=true\n",
            "DATABASE_URL=development\n",
        ):
            self.path.write_text(original + extra)
            with self.assertRaises(deploy.DeployError):
                deploy.load_config(self.root)
        self.path.unlink()
        self.path.symlink_to(self.root / ".env.prod.example")
        with self.assertRaises(deploy.DeployError):
            deploy.prepare_env(self.root)

    def test_public_origins_must_be_https_and_match(self):
        original = self.path.read_text()
        for origin in (
            "http://public.example",
            "https://public.example/path",
            "https://public.example/",
        ):
            self.path.write_text(
                original.replace("APP_ORIGIN=\n", f"APP_ORIGIN={origin}\n")
            )
            with self.assertRaises(deploy.DeployError):
                deploy.load_config(self.root)


class RecordingDeployment(deploy.Deployment):
    def __init__(self, root):
        self.root = root
        self.state = root
        self.backups = root / "backups"
        self.config = {
            "COMPOSE_PROFILES": "test-mail",
            "DB_USER": "hookforge",
            "DB_NAME": "hookforge_db",
            "DEPLOY_BRANCH": "main",
        }
        self.revision = "a" * 40
        self.env = {"DEPLOY_IMAGE_TAG": "a" * 12}
        self.events = []
        self.fail = None
        self.missing_data = False
        self.git_values = {
            ("symbolic-ref", "--quiet", "--short", "HEAD"): "main",
            ("status", "--porcelain", "--untracked-files=all"): "",
            (
                "remote",
                "get-url",
                "origin",
            ): "git@github-hookforge:Egz-on/hookforge.git",
            ("rev-parse", "refs/remotes/origin/main"): "b" * 40,
        }

    def compose(self, *args, **kwargs):
        self.events.append(args)
        if args[:3] == ("ps", "--all", "--quiet"):
            return subprocess.CompletedProcess(
                args, 0, b"" if self.missing_data else b"container-id\n", b""
            )
        if self.fail == "migration" and "--exit-code-from" in args:
            raise deploy.DeployError("migration failed")
        if self.fail == "startup" and "--wait-timeout" in args and "frontend" in args:
            raise deploy.DeployError("health failed")
        if self.fail == "restore" and "--single-transaction" in args:
            raise deploy.DeployError("archive data failed to restore")
        if "pg_restore" in args and "--list" in args:
            if os.read(kwargs["stdin"].fileno(), 5) != b"PGDMP":
                raise deploy.DeployError(
                    "subprocess received an archive at the wrong offset"
                )
        if "pg_dump" in args:
            kwargs["stdout"].write(b"PGDMPtest")
            if self.fail == "dump":
                raise deploy.DeployError("dump failed")
        return subprocess.CompletedProcess(args, 0, b"[]", b"")

    def require_images(self):
        self.events.append(("require_images",))

    def verify_health(self):
        self.events.append(("verify_health",))

    def backup(self):
        self.events.append(("backup",))
        if self.fail == "backup":
            raise deploy.DeployError("backup failed")
        return self.root / "test.dump"

    def git(self, *args, **kwargs):
        self.events.append(("git", *args))
        return self.git_values[args]

    def run(self, args, **kwargs):
        self.events.append(tuple(args))
        code = 1 if "merge-base" in args and self.fail == "diverged" else 0
        return subprocess.CompletedProcess(args, code, b"", b"")


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.deployment = RecordingDeployment(Path(self.temp.name))

    def test_existing_datastores_do_not_contact_registry(self):
        self.deployment.data_up()
        self.assertFalse(any(e[0] == "pull" for e in self.deployment.events))
        up = next(e for e in self.deployment.events if e[0] == "up")
        self.assertEqual(up[up.index("--pull") + 1], "never")

    def test_new_datastores_pull_before_creation(self):
        self.deployment.missing_data = True
        self.deployment.data_up()
        pull = next(i for i, e in enumerate(self.deployment.events) if e[0] == "pull")
        up = next(i for i, e in enumerate(self.deployment.events) if e[0] == "up")
        self.assertLess(pull, up)

    def test_backup_and_migration_failure_prevent_application_start(self):
        for failure in ("backup", "migration"):
            self.deployment.fail = failure
            self.deployment.events.clear()
            with self.assertRaises(deploy.DeployError):
                self.deployment.up()
            self.assertFalse(
                any(
                    "--wait" in event and "frontend" in event
                    for event in self.deployment.events
                )
            )
            self.assertFalse((self.deployment.state / "success.json").exists())

    def test_success_orders_stop_backup_migration_start_health(self):
        self.deployment.up()
        events = self.deployment.events
        indices = [
            next(i for i, event in enumerate(events) if predicate(event))
            for predicate in (
                lambda e: e[0] == "stop",
                lambda e: e[0] == "backup",
                lambda e: "--exit-code-from" in e,
                lambda e: "--wait" in e and "frontend" in e,
                lambda e: e[0] == "verify_health",
            )
        ]
        self.assertEqual(indices, sorted(indices))
        self.assertTrue((self.deployment.state / "success.json").exists())

    def test_health_failure_stops_new_services_and_does_not_record_success(self):
        self.deployment.fail = "startup"
        with self.assertRaises(deploy.DeployError):
            self.deployment.up()
        self.assertEqual(self.deployment.events[-1][0], "stop")
        self.assertFalse((self.deployment.state / "success.json").exists())

    def test_dirty_or_diverged_git_never_merges(self):
        self.deployment.git_values[
            ("status", "--porcelain", "--untracked-files=all")
        ] = " M local.py"
        with self.assertRaises(deploy.DeployError):
            self.deployment.update()
        self.assertFalse(any("fetch" in e for e in self.deployment.events))
        self.deployment.git_values[
            ("status", "--porcelain", "--untracked-files=all")
        ] = ""
        self.deployment.fail = "diverged"
        with self.assertRaises(deploy.DeployError):
            self.deployment.update()
        self.assertFalse(any("merge" in e for e in self.deployment.events))

    def test_failed_preupdate_backup_never_changes_checkout(self):
        self.deployment.fail = "backup"
        with self.assertRaises(deploy.DeployError):
            self.deployment.update()
        self.assertTrue(any("fetch" in e for e in self.deployment.events))
        self.assertFalse(any("merge" in e for e in self.deployment.events))

    def test_failed_dump_is_not_published(self):
        self.deployment.fail = "dump"
        with self.assertRaises(deploy.DeployError):
            deploy.Deployment.backup(self.deployment)
        self.assertEqual(list(self.deployment.backups.iterdir()), [])

    def test_restore_requires_tty_and_exact_confirmation(self):
        path = self.deployment.root / "example.dump"
        path.write_bytes(b"PGDMPtest")
        with patch("sys.stdin.isatty", return_value=False):
            with self.assertRaises(deploy.DeployError):
                self.deployment.restore(path)
        with (
            patch("sys.stdin.isatty", return_value=True),
            patch("builtins.input", return_value="yes"),
        ):
            with self.assertRaises(deploy.DeployError):
                self.deployment.restore(path)
        self.assertEqual(self.deployment.events, [])

    def test_interrupted_restore_blocks_up(self):
        (self.deployment.state / "restore-pending.json").write_text("{}")
        with self.assertRaises(deploy.DeployError):
            self.deployment.up()
        self.assertEqual(self.deployment.events, [])

    def test_failed_staged_restore_never_swaps_database_or_flushes_redis(self):
        path = self.deployment.root / "example.dump"
        path.write_bytes(b"PGDMPtest")
        self.deployment.fail = "restore"
        with (
            patch("sys.stdin.isatty", return_value=True),
            patch("builtins.input", return_value="RESTORE hookforge_db"),
            self.assertRaises(deploy.DeployError),
        ):
            self.deployment.restore(path)
        operations = repr(self.deployment.events)
        self.assertIn("--single-transaction", operations)
        self.assertNotIn("RENAME TO", operations)
        self.assertNotIn("FLUSHDB", operations)

    def test_confirmed_restore_stages_then_swaps_then_clears_sessions(self):
        path = self.deployment.root / "example.dump"
        path.write_bytes(b"PGDMPtest")
        with (
            patch("sys.stdin.isatty", return_value=True),
            patch("builtins.input", return_value="RESTORE hookforge_db"),
        ):
            self.deployment.restore(path)
        events = self.deployment.events
        restore = next(i for i, e in enumerate(events) if "--single-transaction" in e)
        swap = next(i for i, e in enumerate(events) if "RENAME TO" in repr(e))
        flush = next(i for i, e in enumerate(events) if "FLUSHDB" in e)
        self.assertLess(restore, swap)
        self.assertLess(swap, flush)
        self.assertFalse((self.deployment.state / "restore-pending.json").exists())
        self.assertTrue((self.deployment.state / "restore.json").exists())
        self.assertFalse(any(e[0] == "up" and "frontend" in e for e in events))


@unittest.skipUnless(
    shutil.which("docker"), "Docker Compose CLI required, daemon not needed"
)
class ComposeTests(unittest.TestCase):
    setUp = EnvironmentTests.setUp

    def test_resolved_compose_security_and_settings(self):
        config = deploy.load_config(self.root)
        # A hostile/stale shell value must not replace the production file.
        environment = dict(os.environ, DB_PASSWORD="development", DEBUG="true") | config
        environment = {
            k: v for k, v in environment.items() if not k.startswith("COMPOSE_")
        }
        result = subprocess.run(
            [
                "docker",
                "compose",
                "--env-file",
                str(self.path),
                "-f",
                str(ROOT / "compose.prod.yml"),
                "--profile",
                "test-mail",
                "config",
                "--format",
                "json",
            ],
            env=environment,
            capture_output=True,
            check=True,
        )
        model = json.loads(result.stdout)
        services = model["services"]
        for name, service in services.items():
            self.assertEqual(service["platform"], "linux/amd64")
            if name != "frontend":
                self.assertFalse(service.get("ports"), name)
            self.assertTrue(service["mem_limit"], name)
            self.assertEqual(service["logging"]["options"]["max-file"], "3")
            for volume in service.get("volumes", []):
                self.assertNotEqual(volume["type"], "bind")
        self.assertEqual(services["frontend"]["ports"][0]["host_ip"], "127.0.0.1")
        self.assertEqual(services["frontend"]["environment"]["HF_MOCK_API"], "0")
        self.assertEqual(
            services["frontend"]["build"]["context"], str(ROOT / "frontend")
        )
        for name in ("app", "worker", "beat"):
            service = services[name]
            self.assertEqual(
                service["depends_on"]["migrate"]["condition"],
                "service_completed_successfully",
            )
            self.assertEqual(service["environment"]["ENVIRONMENT"], "production")
            self.assertEqual(service["environment"]["DEBUG"], "false")
            self.assertEqual(service["tmpfs"], ["/tmp:size=64m,mode=1777"])
            self.assertEqual(
                service["environment"]["DB_PASSWORD"], config["DB_PASSWORD"]
            )
        self.assertTrue(model["networks"]["data"]["internal"])


if __name__ == "__main__":
    unittest.main()
