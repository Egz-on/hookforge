# Tasks

The tasks follow the proposal's decisions, all chosen by the Product Owner on 2026-11-21:

1. drop Node 18 rather than add a fallback;
2. Node 22 floor;
3. stay at 0.1.0;
4. `SignatureVerificationError` on missing Web Crypto.

Decision 5 (CI matrix 22, 24, 26) is a recommendation the PO confirms at Gate S. Spec scenarios
are cited by name from `specs/javascript-sdk/spec.md`, and design decisions as D1–D5.

## 0. Gates

- [x] 0.1 The Product Owner chose decisions 1–4 on 2026-11-21. They are recorded under
  "Decisions" in `proposal.md`.
- [ ] 0.2 The Product Owner records Gate S in `proposal.md`. Verify that
  `task spec:gate -- raise-js-sdk-node-floor` reports OPEN before any edit outside `openspec/`.

## 1. Web Crypto guard in `verify` (D1)

- [x] 1.1 Write the failing test "Runtime without Web Crypto" in
  `sdks/javascript/test/webhooks.test.ts`: with `vi.stubGlobal("crypto", undefined)` (restored
  in `finally`), verifying the golden vector rejects with `SignatureVerificationError`. Verify it
  fails under `npm test` in `node:22-alpine` with a `ReferenceError`/`TypeError`, not the
  documented error.
- [x] 1.2 Implement the guard in `sdks/javascript/src/webhooks.ts`:
  - resolve `globalThis.crypto?.subtle` after the empty-secret check and before header parsing;
  - raise `SignatureVerificationError` when it is missing;
  - pass `subtle` to the HMAC helper, so the bare `crypto` identifier is no longer used;
  - update the module comment to say Node 22+.

  Verify that 1.1 and the existing "Runtime with Web Crypto is unaffected" golden-vector and
  signature-vector tests pass, and that `npm run typecheck` is clean.

## 2. Realtime and transport wording (D5)

- [x] 2.1 Write the failing test "No WebSocket implementation available" in
  `sdks/javascript/test/realtime.test.ts`: with `vi.stubGlobal("WebSocket", undefined)` and a
  JWT client, iterating `hf.deliveries.stream()` rejects with `HookforgeError` whose message
  contains `Node 22+` and `ws`. Verify it fails on the current "Node 21+" message.
- [x] 2.2 Update the wording:
  - the missing-`WebSocket` message and module comment in `sdks/javascript/src/realtime.ts`;
  - the `stream()` doc comment in `src/resources/deliveries.ts`;
  - the missing-`fetch` message and comment in `src/transport.ts`.

  Verify that 2.1 and the existing "Global WebSocket is used" realtime test pass.

## 3. Declared floor, lockfile and docs (D4, D5)

- [x] 3.1 Set `"engines": { "node": ">=22" }` in `sdks/javascript/package.json` and regenerate
  `sdks/javascript/package-lock.json` with
  `npm install --package-lock-only --ignore-scripts` in `node:22-alpine`. Verify that
  `git diff sdks/javascript/package-lock.json` shows only the root `engines` line ("Manifest
  declares Node 22").
  Deviation, found while doing this task: npm 10 (the CI toolchain) also drops 23 `libc`
  entries. Those are npm 11 metadata that an earlier host-side `npm install` had written, and
  npm 10 never reads them. No version, `resolved` or `integrity` line changed, `npm ci` on
  Node 22 leaves the file unchanged, and `npm audit` matches `main` (one pre-existing low
  advisory). Per AGENTS.md §5 the CI-toolchain output is committed.
- [x] 3.2 Update the Node statements:
  - `sdks/javascript/README.md`: "Node 22+", and the realtime note per D5;
  - `docs/sdk-javascript.md` and `frontend/content/docs/sdk-javascript.mdx`: the intro, the
    frontmatter description and the realtime note;
  - `frontend/lib/marketing/sdk-content.ts`: `sub` and the `deliveries` note.

  Verify that `task validate:frontend` passes for the MDX and marketing edits.

## 4. Floor consistency check (D2)

- [x] 4.1 Add the stdlib-only `scripts/check_sdk_node_floor.py`, implementing the rules in D2.
  Verify by hand, on a scratch copy outside the repository, that it fails with file and line
  against `main`'s files. Verify that it passes on this branch only after group 5's pins are in.
- [x] 4.2 Add a `node-floor` step to `scripts/validate/sdk.sh` that runs the script. Add the
  same check as a step in the `examples` job of `.github/workflows/sdk-ci.yml`, and add
  `docs/sdk-javascript.md`, `frontend/content/docs/sdk-javascript.mdx` and
  `frontend/lib/marketing/sdk-content.ts` to SDK CI's `push` and `pull_request` path filters.
  Verify that `task validate:backend` (ruff and mypy on the script) is green ("Documentation
  names the same floor").

## 5. Toolchain pins (D3)

- [x] 5.1 In `.github/workflows/sdk-ci.yml`, give the `js-sdk` job a
  `strategy.matrix.node-version: ["22", "24", "26"]` with `fail-fast: false`, used by
  `setup-node`, and move the examples job's Node to `"22"`. Move `js-types-drift` in
  `.github/workflows/contract.yml` and `.github/workflows/release-js.yml` to `"22"`. Verify the
  YAML parses (`python3 -c 'import yaml…'`, or `actionlint` if installed) and that
  `scripts/check_sdk_node_floor.py` sees the floor as the first matrix entry ("CI covers the
  floor and newer LTS lines").
- [x] 5.2 Move `scripts/validate/sdk.sh` to `node:22-alpine` and update its header comment.
  Update the `validate:sdk` description in `Taskfile.yml` and the `task validate:sdk` row in
  `AGENTS.md` §8 to say Node 22. Verify that `task validate:sdk` passes end to end, including
  `js-npm-ci` (lockfile unchanged under Node 22's npm) and `node-floor` ("Local validation runs
  on the floor").

## 6. Integration checks

- [x] 6.1 Run a consumer-install smoke test outside the repository: pack the SDK in
  `node:22-alpine` and install the tarball into a clean project on Node 22, 24 and 26. Verify
  ESM import, CJS `require`, all 7 shared vectors and TypeScript resolution ("Shared signature
  vectors pass on every tested line"). On Node 18, verify that `verify` now rejects with
  `SignatureVerificationError`: an unsupported runtime, but the guard's real-world case.
- [x] 6.2 Run `task validate:sdk`, `task validate:frontend`, `task validate:backend`,
  `task validate:security` and `task spec:validate`. Record the results, and any failure with
  its output, in the PR.
  Result (`task validate:all`, 2026-11-21): backend, integration, frontend, e2e, sdk (13/13)
  and specs pass. Security fails only on `npm-audit-frontend`: 18 advisories (14 moderate,
  4 high) in typescript-eslint. These are pre-existing: `main` @ `67fd283` gives the same
  report and exit 1, and this change does not touch `frontend/package*.json`.
- [ ] 6.3 Have the change independently reviewed with `hookforge-review` (Codex), using a
  scenario-to-test map in the PR description.

## Workflow follow-up

- Gate M: the Product Owner merges the PR (each push and PR creation is approved at the
  permission prompt).
- After the merge, `/openspec-archive-change raise-js-sdk-node-floor` creates
  `openspec/specs/javascript-sdk/spec.md`, then run `task spec:validate`.
- A separate, optional change could remove the `ws` peer dependency now that every supported
  Node has a global `WebSocket`.
