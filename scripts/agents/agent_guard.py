#!/usr/bin/env python3
"""Hookforge agent guard — a PreToolUse hook shared by Claude Code and OpenAI Codex.

Reads the hook payload (JSON) on stdin and exits 2 with a reason on stderr to BLOCK the tool
call; exits 0 to allow it. Both hosts document exit code 2 as "deny" for PreToolUse.

What it enforces (AGENTS.md §3, §5, §6):
  * one writer per worktree: no writes to the integration (primary) checkout, to another
    worktree, or to a worktree whose lock reason names a different owner;
  * no secret files (.env, keys), no git internals, no QA artifacts inside the repo;
  * no forged approvals (an agent may not write `Status: APPROVED` into an OpenSpec proposal);
  * no remote/destructive/production commands: force/delete pushes and pushes to main,
    history/branch/worktree destruction, PR merges and other GitHub writes, ssh/scp, deploy
    tooling, raw Alembic, volume pruning, publishing. A plain push of a named feature branch
    and `gh pr create` pass through to the host's permission prompt (asked every time).

It is a guard rail against mistakes, not a sandbox: anything it cannot parse is judged on the
raw text, and shell constructs it does not model are reported in docs/engineering.
Stdlib only, Python 3.9+.
"""

from __future__ import annotations

import json
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path

WRITE_TOOLS = {
    "Edit",
    "Write",
    "MultiEdit",
    "NotebookEdit",
    "apply_patch",
    "write_file",
    "edit_file",
}
SHELL_TOOLS = {
    "Bash",
    "shell",
    "local_shell",
    "exec_command",
    "unified_exec",
    "container.exec",
}
ESCAPE_ENV = (
    "HOOKFORGE_ALLOW_INTEGRATION_WRITE"  # set only by the PO when launching an agent
)

APPROVAL_RE = re.compile(
    r"^\s*[-*]?\s*\**\s*status\s*\**\s*:\s*\**\s*approved\b", re.I | re.M
)
SECRET_NAME_RE = re.compile(
    r"^(\.env(\..+)?|.*\.pem|.*\.key|id_(rsa|ed25519|ecdsa)(\.pub)?)$"
)
SEPARATORS = {";", "&&", "||", "|", "&", "\n"}


class Blocked(Exception):
    def __init__(self, rule: str, reason: str) -> None:
        super().__init__(f"{rule}: {reason}")
        self.rule, self.reason = rule, reason


# --------------------------------------------------------------------------- repo context
def _git(args: list[str], cwd: Path) -> str | None:
    try:
        out = subprocess.run(
            ["git", *args], cwd=cwd, capture_output=True, text=True, timeout=10
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return out.stdout.strip() if out.returncode == 0 else None


def repo_context(cwd: Path) -> dict | None:
    top = _git(["rev-parse", "--show-toplevel"], cwd)
    common = _git(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd)
    if not top or not common:
        return None
    common_path = Path(common).resolve()
    primary = common_path.parent if common_path.name == ".git" else None
    worktrees: list[tuple[Path, str]] = []
    listing = _git(["worktree", "list", "--porcelain"], cwd) or ""
    current: Path | None = None
    reason = ""
    for line in listing.splitlines() + [""]:
        if line.startswith("worktree "):
            current, reason = Path(line[len("worktree ") :]).resolve(), ""
        elif line.startswith("locked"):
            reason = line[len("locked") :].strip()
        elif not line and current is not None:
            worktrees.append((current, reason))
            current = None
    return {"top": Path(top).resolve(), "primary": primary, "worktrees": worktrees}


def _owner(reason: str) -> str | None:
    match = re.search(r"owner=([a-z0-9_-]+)", reason)
    return match.group(1) if match else None


def _containing_worktree(path: Path, ctx: dict) -> tuple[Path, str] | None:
    best: tuple[Path, str] | None = None
    for root, reason in ctx["worktrees"]:
        try:
            path.relative_to(root)
        except ValueError:
            continue
        if best is None or len(str(root)) > len(str(best[0])):
            best = (root, reason)
    return best


# --------------------------------------------------------------------------- write checks
def check_write(
    target: Path, content: str, ctx: dict | None, agent: str, cwd: Path
) -> None:
    if SECRET_NAME_RE.match(target.name) and not target.name.endswith(".example"):
        raise Blocked("secret-file", f"agents never write secret files ({target.name})")
    home = Path.home()
    for sensitive in (
        ".ssh",
        ".aws",
        ".gnupg",
        ".config/gh",
        ".codex/auth.json",
        ".claude/.credentials.json",
    ):
        try:
            target.relative_to(home / sensitive)
            raise Blocked("credentials", f"agents never write under ~/{sensitive}")
        except ValueError:
            pass
    if ".git" in target.parts:
        raise Blocked(
            "git-internals", "agents never edit .git internals; use git commands"
        )
    if ctx is None:
        return  # not inside a git repository: outside this guard's jurisdiction
    holder = _containing_worktree(target, ctx)
    if holder is None:
        return  # outside every worktree of this repository (e.g. scratch or /tmp)
    root, reason = holder
    relative = target.relative_to(root)
    if relative.parts[:1] == ("artifacts",):
        raise Blocked(
            "qa-artifacts", "QA artifacts live outside the repo ($HOOKFORGE_QA_DIR)"
        )
    if (
        ctx["primary"] is not None
        and root == ctx["primary"]
        and os.environ.get(ESCAPE_ENV) != "1"
    ):
        raise Blocked(
            "integration-checkout",
            f"{root} is the integration checkout; agents work in their own worktree",
        )
    if root != ctx["top"]:
        raise Blocked(
            "foreign-worktree",
            f"{target} belongs to worktree {root}, not this session's {ctx['top']}",
        )
    owner = _owner(reason)
    if owner is not None and owner != agent:
        raise Blocked(
            "worktree-owner", f"worktree {root} is owned by '{owner}', not '{agent}'"
        )
    if relative.match("openspec/changes/*/proposal.md") or relative.match(
        "openspec/changes/archive/*/proposal.md"
    ):
        if APPROVAL_RE.search(content or ""):
            raise Blocked(
                "forged-approval",
                "only the Product Owner records `Status: APPROVED` (Gate S)",
            )


def _patch_targets(patch: str) -> list[tuple[str, str]]:
    """(path, added text) pairs from a Codex `apply_patch` envelope."""
    targets: list[tuple[str, str]] = []
    path, added = None, []
    for line in patch.splitlines():
        header = re.match(r"\*\*\* (?:Add|Update|Delete) File: (.+)", line) or re.match(
            r"\*\*\* Move to: (.+)", line
        )
        if header:
            if path:
                targets.append((path, "\n".join(added)))
            path, added = header.group(1).strip(), []
        elif line.startswith("+") and path:
            added.append(line[1:])
    if path:
        targets.append((path, "\n".join(added)))
    return targets


# --------------------------------------------------------------------------- shell checks
def _split_commands(command: str) -> list[list[str]]:
    lexer = shlex.shlex(
        command.replace("\n", " ; "), posix=True, punctuation_chars=";&|"
    )
    lexer.whitespace_split = True
    commands, current = [], []
    for token in lexer:
        if token in SEPARATORS or set(token) <= set(";&|"):
            if current:
                commands.append(current)
            current = []
        else:
            current.append(token)
    if current:
        commands.append(current)
    return commands


def _strip_prefix(tokens: list[str]) -> list[str]:
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        if re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", tok):  # VAR=value prefix
            i += 1
        elif tok in {
            "env",
            "command",
            "builtin",
            "exec",
            "nohup",
            "time",
            "sudo",
            "doas",
            "xargs",
        }:
            i += 1
            while i < len(tokens) and tokens[i].startswith("-"):
                i += 1
        else:
            break
    return tokens[i:]


GIT_GLOBAL_WITH_VALUE = {
    "-C",
    "-c",
    "--git-dir",
    "--work-tree",
    "--namespace",
    "--exec-path",
    "--config-env",
}


def _git_subcommand(args: list[str]) -> tuple[str | None, list[str]]:
    i = 0
    while i < len(args):
        tok = args[i]
        if tok in GIT_GLOBAL_WITH_VALUE:
            i += 2
        elif tok.startswith("-"):
            i += 1
        else:
            return tok, args[i + 1 :]
    return None, []


def _flags(args: list[str]) -> set[str]:
    flags: set[str] = set()
    for tok in args:
        if tok.startswith("--"):
            flags.add(tok.split("=", 1)[0])
        elif tok.startswith("-") and len(tok) > 1:
            flags.update("-" + ch for ch in tok[1:])
    return flags


PROTECTED_BRANCHES = {"main", "master"}
PUSH_BLOCKED_FLAGS = {
    "--force",
    "-f",
    "--force-with-lease",
    "--force-if-includes",
    "--mirror",
    "--delete",
    "-d",
    "--all",
    "--tags",
    "--prune",
}


def check_push(rest: list[str]) -> None:
    """Gate G-REMOTE: a plain push of a named feature branch is left to the host's
    permission prompt (the PO approves each push); everything else is blocked here.
    """
    if _flags(rest) & PUSH_BLOCKED_FLAGS:
        raise Blocked(
            "git-push-force",
            "force, delete, mirror and bulk pushes are not allowed (the PO does those)",
        )
    positional = [tok for tok in rest if not tok.startswith("-")]
    refspecs = positional[1:]  # positional[0] is the remote
    if not refspecs:
        raise Blocked(
            "git-push-implicit", "name the branch: git push <remote> <feature-branch>"
        )
    for spec in refspecs:
        if spec.startswith("+"):
            raise Blocked("git-push-force", "a '+' refspec is a force push")
        source, colon, target = spec.partition(":")
        if colon and not source:
            raise Blocked(
                "git-push-delete", "pushing ':branch' deletes a remote branch"
            )
        branch = (target or source).removeprefix("refs/heads/")
        if branch in PROTECTED_BRANCHES or branch == "HEAD":
            raise Blocked(
                "git-push-main",
                "main changes only through a reviewed PR the PO merges; push a feature branch",
            )


def check_git(args: list[str]) -> None:
    sub, rest = _git_subcommand(args)
    flags = _flags(rest)
    if sub == "push":
        check_push(rest)
    if sub == "reset" and flags & {"--hard", "--merge", "--keep"}:
        raise Blocked(
            "git-reset",
            "discarding work with reset --hard/--merge/--keep is not allowed",
        )
    if sub == "clean" and ("-f" in flags or "--force" in flags):
        raise Blocked("git-clean", "git clean -f deletes untracked work")
    if sub == "checkout" and (
        "--" in rest or "." in rest or "-f" in flags or "--force" in flags
    ):
        raise Blocked(
            "git-checkout-discard", "checking out over local changes discards work"
        )
    if sub == "restore" and not (flags <= {"--staged", "-S"} and flags):
        raise Blocked(
            "git-restore",
            "git restore (worktree) discards changes; only --staged is allowed",
        )
    if sub == "branch" and flags & {
        "-d",
        "-D",
        "--delete",
        "-m",
        "-M",
        "--move",
        "-f",
        "--force",
        "-u",
        "--set-upstream-to",
    }:
        raise Blocked(
            "git-branch",
            "deleting/renaming/retargeting branches needs the Product Owner",
        )
    if (
        sub == "worktree"
        and rest[:1]
        and rest[0] in {"remove", "prune", "move", "lock", "unlock", "repair"}
    ):
        raise Blocked(
            "git-worktree",
            "worktree layout and ownership locks are managed by the Product Owner",
        )
    if sub == "stash" and rest[:1] and rest[0] in {"drop", "clear"}:
        raise Blocked("git-stash", "dropping stashes destroys work")
    if sub in {
        "rebase",
        "filter-branch",
        "filter-repo",
        "replace",
        "gc",
        "reflog",
        "prune",
    }:
        raise Blocked(
            f"git-{sub}", "history rewriting/garbage collection needs the Product Owner"
        )
    if sub == "update-ref" and (
        flags & {"-d", "--delete"} or any("refs/backup" in a for a in rest)
    ):
        raise Blocked(
            "git-update-ref",
            "deleting refs or touching backup refs needs the Product Owner",
        )
    if sub == "tag" and flags & {"-d", "--delete", "-f", "--force"}:
        raise Blocked("git-tag", "deleting or moving tags needs the Product Owner")
    if sub == "config" and not (
        flags
        & {
            "--get",
            "--get-all",
            "--get-regexp",
            "--list",
            "-l",
            "--show-origin",
            "--show-scope",
        }
    ):
        raise Blocked(
            "git-config",
            "changing git configuration (hooks, remotes, upstreams) needs the Product Owner",
        )
    if (
        sub == "remote"
        and rest[:1]
        and rest[0] in {"add", "remove", "rm", "rename", "set-url", "set-head", "prune"}
    ):
        raise Blocked("git-remote", "changing remotes needs the Product Owner")


def _is_secret_path(tok: str) -> bool:
    name = Path(tok).name
    return bool(SECRET_NAME_RE.match(name)) and not name.endswith(".example")


def check_command(
    tokens: list[str], raw: str, ctx: dict | None, depth: int = 0
) -> None:
    tokens = _strip_prefix(tokens)
    if not tokens:
        return
    prog = Path(tokens[0]).name
    args = tokens[1:]
    joined = " ".join(tokens)

    if prog in {"sh", "bash", "zsh", "dash"} and depth < 3:
        # `-c`, or a short-option cluster containing c (`-lc`, `-ec`) as Codex emits.
        script_flag = next(
            (
                i
                for i, a in enumerate(args[:-1])
                if re.fullmatch(r"-[a-zA-Z]*c[a-zA-Z]*", a)
            ),
            None,
        )
        if script_flag is not None:
            evaluate_shell(args[script_flag + 1], ctx, depth + 1)
            return
    if prog == "git":
        check_git(args)
    if prog == "gh":
        sub = args[:2]
        if (
            sub[:1] == ["pr"]
            and sub[1:2]
            and sub[1]
            in {
                # `create` is left to the host's permission prompt (asked each time).
                "merge",
                "close",
                "reopen",
                "review",
                "comment",
                "edit",
                "ready",
            }
        ):
            raise Blocked("gh-write", "GitHub write operations are Gate G-REMOTE")
        if (
            sub[:1]
            and sub[0] in {"release", "secret", "variable", "workflow", "ruleset"}
            and sub[1:2] != ["list"]
            and sub[1:2] != ["view"]
        ):
            raise Blocked(
                "gh-write", "GitHub release/secret/workflow changes are Gate G-REMOTE"
            )
        if (
            sub[:1] == ["repo"]
            and sub[1:2]
            and sub[1] in {"create", "delete", "edit", "rename", "archive", "fork"}
        ):
            raise Blocked("gh-write", "repository settings are Gate G-REMOTE")
        if sub[:1] == ["api"] and (
            re.search(r"(-X|--method)\s*(POST|PUT|PATCH|DELETE)", joined, re.I)
            or {"-f", "-F", "--field", "--raw-field"} & set(args)
        ):
            raise Blocked("gh-api-write", "GitHub API writes are Gate G-REMOTE")
    if prog in {"ssh", "scp", "sftp", "mosh"} or (
        prog == "rsync" and any(":" in a and not a.startswith("-") for a in args)
    ):
        raise Blocked("remote-host", "no access to servers (Gate G-PROD)")
    if any(
        marker in joined
        for marker in (
            "Taskfile.deploy.yml",
            "deploy/production/",
            "compose.prod.yml",
            ".env.prod",
        )
    ):
        raise Blocked("production", "production deployment tooling is Gate G-PROD")
    if prog == "task" and any(
        a in {"nuke", "down", "psql", "redis-cli"}
        or a.startswith("migrate")
        and a != "migrate:new"
        for a in args
    ):
        raise Blocked(
            "dev-stack",
            "tasks that change or open the persistent dev stack need the Product Owner",
        )
    if prog in {"psql", "pg_dump", "pg_restore", "redis-cli"}:
        raise Blocked(
            "persistent-db",
            "direct database access is not allowed; use task validate:* (disposable)",
        )
    alembic_args = (
        args
        if prog == "alembic"
        else args[args.index("alembic") + 1 :]
        if "alembic" in args
        else None
    )
    if alembic_args is not None and set(alembic_args) & {
        "upgrade",
        "downgrade",
        "stamp",
    }:
        raise Blocked(
            "raw-migration",
            "migrations run only inside task validate:integration (disposable DB); G-MIG otherwise",
        )
    if prog == "docker":
        sub = [a for a in args if not a.startswith("-")]
        if sub[:2] in (
            ["system", "prune"],
            ["volume", "prune"],
            ["image", "prune"],
            ["builder", "prune"],
        ):
            raise Blocked(
                "docker-prune", "pruning Docker state can destroy persistent volumes"
            )
        if sub[:2] in (["volume", "rm"], ["volume", "remove"]) and not all(
            v.startswith("hf-val-") for v in sub[2:]
        ):
            raise Blocked(
                "docker-volume-rm", "only disposable hf-val-* volumes may be removed"
            )
        if "compose" in sub and "down" in sub and ({"-v", "--volumes"} & set(args)):
            raise Blocked(
                "docker-down-volumes", "`compose down -v` deletes persistent volumes"
            )
    if (
        prog in {"npm", "pnpm", "yarn", "uv", "poetry", "twine", "cargo"}
        and args[:1]
        and args[0] in {"publish", "upload"}
    ):
        raise Blocked(
            "publish", "publishing packages is a release action (Product Owner)"
        )
    if prog == "rm" and _flags(args) & {"-r", "-R", "--recursive"}:
        home = str(Path.home())
        roots = {"/", home, "~", "$HOME", ".", "..", "*"}
        if ctx is not None:
            roots |= {str(r) for r, _ in ctx["worktrees"]}
        for target in (a for a in args if not a.startswith("-")):
            resolved = (
                str(Path(os.path.expanduser(target)).resolve())
                if target not in {"~", "$HOME", "*"}
                else target
            )
            if target in roots or resolved in roots or ".git" in Path(target).parts:
                raise Blocked("rm-recursive", f"refusing recursive delete of {target}")
    if prog in {
        "cat",
        "less",
        "more",
        "head",
        "tail",
        "bat",
        "grep",
        "rg",
        "sed",
        "awk",
        "cp",
        "mv",
        "base64",
        "xxd",
        "strings",
        "source",
        ".",
        "open",
        "nl",
        "od",
    }:
        if any(_is_secret_path(a) for a in args if not a.startswith("-")):
            raise Blocked(
                "secret-read", "agents never read or copy secret files (.env, keys)"
            )


def evaluate_shell(command: str, ctx: dict | None, depth: int = 0) -> None:
    if re.search(
        r"\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(sh|bash|zsh|python3?)\b", command
    ):
        raise Blocked("pipe-to-shell", "piping downloads into a shell is not allowed")
    try:
        commands = _split_commands(command)
    except ValueError:
        # Unbalanced quotes etc.: fall back to conservative text checks.
        if re.search(r"\bgit\b.*\bpush\b", command):
            raise Blocked("git-push", "pushing is Gate G-REMOTE (unparseable command)")
        commands = [command.split()]
    for tokens in commands:
        check_command(tokens, command, ctx, depth)


# --------------------------------------------------------------------------- entry point
def _shell_command(tool_input: dict) -> str | None:
    value = tool_input.get("command", tool_input.get("cmd"))
    if isinstance(value, list):
        return shlex.join(str(v) for v in value)
    return value if isinstance(value, str) else None


def decide(payload: dict, agent: str) -> None:
    tool = str(payload.get("tool_name") or payload.get("tool") or "")
    tool_input = payload.get("tool_input") or payload.get("input") or {}
    if isinstance(tool_input, str):
        tool_input = {"input": tool_input}
    cwd = Path(payload.get("cwd") or os.getcwd()).resolve()
    ctx = repo_context(cwd)

    patch = tool_input.get("patch") or tool_input.get("input")
    if isinstance(patch, str) and "*** Begin Patch" in patch:
        for rel, added in _patch_targets(patch):
            check_write((cwd / rel).resolve(), added, ctx, agent, cwd)
        return
    if tool in WRITE_TOOLS or {"file_path", "notebook_path"} & set(tool_input):
        raw_path = (
            tool_input.get("file_path")
            or tool_input.get("notebook_path")
            or tool_input.get("path")
        )
        if not raw_path:
            raise Blocked("unparseable", f"{tool} call without a target path")
        target = Path(raw_path)
        target = (target if target.is_absolute() else cwd / target).resolve()
        content = tool_input.get("content") or tool_input.get("new_string") or ""
        for edit in tool_input.get("edits") or []:
            content += "\n" + str(edit.get("new_string", ""))
        check_write(target, content, ctx, agent, cwd)
        return
    command = _shell_command(tool_input)
    if tool in SHELL_TOOLS or command is not None:
        if command is None:
            raise Blocked("unparseable", f"{tool} call without a command")
        evaluate_shell(command, ctx)


def main(argv: list[str]) -> int:
    agent = "claude"
    if "--agent" in argv:
        agent = argv[argv.index("--agent") + 1]
    try:
        payload = json.loads(sys.stdin.read() or "{}")
    except json.JSONDecodeError:
        print(
            "hookforge-guard: BLOCKED (unparseable): hook payload is not JSON",
            file=sys.stderr,
        )
        return 2
    try:
        decide(payload, agent)
    except Blocked as blocked:
        print(
            f"hookforge-guard: BLOCKED ({blocked.rule}): {blocked.reason}. "
            "Do not work around this guard; report it to the Product Owner.",
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
