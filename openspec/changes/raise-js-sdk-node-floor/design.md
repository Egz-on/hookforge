# Design

## Context

See proposal.md (Why) for the evidence. The constraints that shape the approach:

- The SDK deliberately has no `node:crypto` import: one build serves Node, browsers and edge
  runtimes through the Web Crypto global. `webhooks.ts` references the bare identifier `crypto`,
  and on a runtime where that global is undeclared this throws `ReferenceError`.
- Sending events does not need Web Crypto, so the SDK must keep importing cleanly on a runtime
  without it. Only `verify` needs it.
- The Node version appears in four kinds of place that drift independently:
  - the manifest (`engines`);
  - prose (README, the MkDocs page, the website MDX page, marketing copy);
  - source strings (comments, two error messages);
  - toolchain pins (three workflows, `scripts/validate/sdk.sh`, `AGENTS.md`, the Taskfile).

  Today nothing ties them together, which is how "Node 18+" survived untested.
- `ws` is an optional peer dependency and is not installed in the SDK's dev tree, so "no
  `WebSocket` at all" can be reproduced in a unit test by un-stubbing the global.

## Goals / Non-Goals

**Goals:**
- Make the declared floor, the documented floor and the tested floor one number, and fail a
  check when they disagree.
- Make `verify` fail with its documented error type on any runtime without Web Crypto,
  without changing behaviour where Web Crypto exists.

**Non-Goals:**
- Runtime enforcement of the Node version: no version sniffing and no throwing at import. The
  `engines` field stays advisory, as in every npm package.
- Changing the realtime transport or removing `ws`.
- Testing the packed tarball in CI. That smoke test stays a manual or local check, recorded in
  the proposal's evidence.

## Decisions

### 1. Targeted Web Crypto guard inside `verify`, not a blanket catch

`verify` reads `globalThis.crypto?.subtle` once, right after the existing empty-secret check and
before parsing the header. A missing value raises
`SignatureVerificationError("Web Crypto is unavailable in this runtime (Node 22+ required)")`.
The resolved `subtle` object is passed to the HMAC helper, so no code path touches the bare
`crypto` identifier again. Optional chaining on `globalThis` cannot throw, so this is safe on any
runtime.

- *Alternative: wrap the HMAC calls in try/catch and convert every error to
  `SignatureVerificationError`.* Rejected: it would also mask real defects (a bad
  `BufferSource`, a future API misuse) as "invalid signature", which makes bugs look like
  attacks.
- *Alternative: check at module load.* Rejected: it would break `import "hookforge"` for users
  who only send events.

The empty-secret check stays first. Both checks are configuration or environment failures that
must not depend on attacker-controlled input such as the header.

### 2. One repository check ties the floor together

A new stdlib-only script, `scripts/check_sdk_node_floor.py`, reads the floor `N` from
`sdks/javascript/package.json` (`engines.node` must be exactly `>=N`) and fails, naming file and
line, when:

- a prose file does not mention `Node N+` (the SDK README, `docs/sdk-javascript.md`,
  `frontend/content/docs/sdk-javascript.mdx`, `frontend/lib/marketing/sdk-content.ts`);
- any of those files, or any `sdks/javascript/src/**/*.ts` file, mentions a Node line below `N`
  (a `Node 1x` or `Node 2x` reference with a number below `N`, including ranges like
  `Node 18–20`);
- the floor is not the first entry of the `js-sdk` job's `node-version` matrix in
  `.github/workflows/sdk-ci.yml`, or `scripts/validate/sdk.sh` does not use `node:N-alpine`.

It runs in two places:
- as a `node-floor` step of `task validate:sdk`;
- as a step in SDK CI (the `examples` job already checks out the whole repo, so it needs no new
  setup). SDK CI's path filters gain the three prose files outside `sdks/`, so editing them
  triggers the check.

- *Alternative: a Vitest test inside the SDK.* Rejected: it would read files outside the
  package (`frontend/`, `docs/`) and break when the SDK is tested on its own.
- *Alternative: plain `grep` in `sdk.sh`.* Rejected: it cannot read the matrix and the manifest
  together or report useful locations, and it would not run in CI.

`docs/faza5.md` is excluded on purpose: it is a historical plan, not a support statement.

### 3. CI matrix and pins

- The `js-sdk` job gets `strategy.matrix.node-version: ["22", "24", "26"]` with
  `fail-fast: false`, mirroring the Python job, which tests its floor and a current interpreter.
- The single-version jobs move to the floor, `"22"`: contract drift (`js-types-drift`), release
  (`release-js.yml`), and the examples job's Node.
- `scripts/validate/sdk.sh` moves to `node:22-alpine`, which is already the image
  `validate:frontend` and `validate:security` use. Node 22 ships npm 10, the same major the
  lockfile is held to, so `npm ci` stays drift-free.

### 4. Lockfile

`package-lock.json` copies `engines` into its root package entry. It is regenerated with
`npm install --package-lock-only --ignore-scripts` inside `node:22-alpine`, never with the host's
npm 11. The expected diff is that single line; any other diff is a failure to investigate, not to
commit.

### 5. Wording

The realtime note becomes: "global `WebSocket` on Node 22+, browsers and edge; on a runtime
without one, install the optional `ws` peer". The missing-`WebSocket` error says `use Node 22+
or install \`ws\``, and the missing-`fetch` error says `Node 22+ or pass \`fetch\``.

## Security

- `verify` keeps failing closed on every runtime. The change only turns an uncaught
  `ReferenceError` (a crashed request handler) into the documented `SignatureVerificationError`
  (a rejected request). There is no path where a payload is returned without a successful
  constant-time comparison.
- The error message reveals only that the runtime lacks Web Crypto: no secret, header or body.
- Signature scheme, tolerance, constant-time comparison and the empty-secret guard are
  unchanged. No CI security gate is removed. `validate:security`'s `npm audit` already runs on
  `node:22-alpine`.

## Data and migrations

None.

## Rollout and rollback

- The SDK is unpublished. Merging changes the repository's declared support, docs and CI only.
  The first `js-v*` release ships with `engines: >=22`.
- CI effect on merge: SDK CI runs the JS suite three times (22, 24, 26). Release and drift jobs
  use 22.
- Rollback: revert the merge commit. Nothing is persisted or deployed by this change.

## Test plan

Test-first:
- `sdks/javascript/test/webhooks.test.ts`: with `vi.stubGlobal("crypto", undefined)`, verifying
  the golden vector rejects with `SignatureVerificationError` and returns nothing. The existing
  golden-vector test covers the unaffected path.
- `sdks/javascript/test/realtime.test.ts`: with `vi.stubGlobal("WebSocket", undefined)` (`ws`
  is not installed), starting the stream rejects with `HookforgeError` whose message contains
  `Node 22+` and `ws`.

Checks:
- `scripts/check_sdk_node_floor.py` passes on the change. As an ad-hoc negative check, it fails
  on `main` (it would report `>=18` and the "Node 18+" lines).
- `task validate:sdk`: Node 22 JS checks, the `node-floor` step, the Python SDK and the
  examples.
- `task validate:frontend` for the MDX and marketing copy edits.
- `task validate:backend`: ruff and mypy cover the new script.
- `task spec:validate`.
- A manual consumer-install smoke on Node 22, 24 and 26 with the packed tarball, as in the
  proposal's evidence, plus Node 18 to confirm `verify` now rejects with
  `SignatureVerificationError`.

## Risks / Trade-offs

- [Integrators still on Node 20 get only an `npm install` engine warning, and a working SDK
  that is no longer tested there] → This is what dropping support means. Documented in the
  README and docs, and nothing is published yet.
- [The prose check is pattern-based and could flag a legitimate future sentence such as
  "unlike Node 20, …"] → The file list is short and explicit. The script reports file and line,
  so a false positive is quick to reword.
- [Node 26 in the matrix triples JS CI minutes for SDK changes] → SDK CI is path-filtered and
  the suite runs in seconds. The PO can narrow the matrix at Gate S (proposal decision 5).
- [The frontend redesign worktree may also edit `sdk-content.ts`] → The edit is two strings.
  A conflict is trivial to resolve and will be called out in the PR.
