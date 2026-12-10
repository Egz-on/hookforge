# Proposal: raise the JavaScript SDK's Node.js floor to 22 and fail closed without Web Crypto

> **Product Owner decisions (2026-11-21):** drop Node 18 ("Drop Node 18"); the new floor is
> Node 22, not 20; `webhooks.verify` raises the documented error when Web Crypto is missing;
> the package stays at 0.1.0. Gate S is still closed until the PO records the approval below.

## Why

The JavaScript SDK declares `engines.node: ">=18"` and its docs say "Node 18+", but nothing ever
tests Node 18: SDK CI, the release job and `task validate:sdk` all run Node 20. A
consumer-install smoke test on 2026-11-21 (`main` @ `67fd283`, packed tarball installed into a
clean project) showed the gap is real:

- **Node 18:** `webhooks.verify` throws `ReferenceError: crypto is not defined` for every
  input, because Node 18 exposes Web Crypto as a global only behind
  `--experimental-global-webcrypto`. A `ReferenceError` escapes the documented
  `catch (e) { if (e instanceof SignatureVerificationError) … }`, so a receiver crashes instead
  of rejecting the request. It still fails closed: nothing forged is accepted.
- **Node 20, 22, 24:** ESM import, CJS `require`, all 7 shared signature vectors, a client
  call and the TypeScript types (`nodenext`, `bundler`, `node10`) all pass.

Node 18 reached end-of-life on 2025-04-30 and Node 20 on 2026-04-30. Node 22 is the oldest
line still maintained (until April 2027). The SDK has never been published (no `js-v*` tag), so
setting the floor now changes no released promise.

Two related statements are also wrong today. The realtime docs and error message say Node 21
has a global `WebSocket`, but Node 21 needed a flag; Node 22 is the first line with it on by
default (verified: Node 20 `typeof WebSocket` is `undefined`, Node 22 is `function`). And
`transport.ts`'s missing-`fetch` error still names Node 18.

## What Changes

- **BREAKING (declared support only):** `sdks/javascript/package.json` `engines.node` goes
  from `">=18"` to `">=22"`. There is no code path change on Node 22+. The package version stays
  `0.1.0`: no release ever promised Node 18 or 20 (decision 3).
- `webhooks.verify` checks for `globalThis.crypto.subtle` first and, when it is missing,
  rejects with `SignatureVerificationError` (the documented type) instead of letting a raw
  `ReferenceError`/`TypeError` escape. This is the same fail-closed pattern `verify` already uses
  for an empty secret.
- Every user-facing statement of the Node range names Node 22:
  - the SDK README;
  - `docs/sdk-javascript.md` and `frontend/content/docs/sdk-javascript.mdx`;
  - the marketing SDK page copy in `frontend/lib/marketing/sdk-content.ts`;
  - the source doc comments;
  - the missing-`fetch` and missing-`WebSocket` error messages.

  The realtime note becomes: global `WebSocket` on Node 22+, browsers and edge; the optional
  `ws` peer dependency only as a fallback for runtimes without one.
- The declared floor is what gets tested:
  - the SDK CI `js-sdk` job runs on a Node matrix of 22, 24 and 26 (the floor plus the newer
    LTS lines);
  - the SDK contract-drift job, the JS release job and the examples job move from Node 20 to 22;
  - `task validate:sdk` runs the JS SDK on `node:22-alpine`;
  - `AGENTS.md` §8 and the Taskfile description say Node 22.
- A new `node-floor` step in `task validate:sdk` fails when `engines.node` disagrees with the
  documented floor or when a stale "Node 18"/"Node 20"/"Node 21" support statement remains in
  the files above.

Out of scope:
- the Python SDK (its `>=3.9` floor is tested in CI and passed the same smoke test);
- removing the `ws` peer dependency or its code path (on every supported Node the global
  `WebSocket` now wins, so `ws` is only a fallback; removing it is a separate change);
- a `node:crypto` fallback (rejected by the PO in favour of dropping the runtime);
- publishing a release;
- running the packed-tarball install test in CI;
- the frontend's own Node version (already 22);
- the historical phase plan `docs/faza5.md`, which records what was planned at the time and is
  not a status document.

No BMAD story exists: this is a standalone fix found by an SDK install check, not part of an
epic in `docs/planning/`.

## Decisions

1. **Drop Node 18 instead of adding a `node:crypto` fallback** (chosen by the Product Owner on
   2026-11-21, "Drop Node 18"). A fallback would mean importing `node:crypto`, which the SDK
   avoids on purpose so the same build runs in browsers and edge runtimes.
2. **New floor: Node 22 (a)** (chosen by the Product Owner on 2026-11-21). Node 22 is the oldest
   maintained line and has a built-in `WebSocket`. (b, Node 20, not chosen: it has been EOL
   since 2026-04-30, so the floor would be an unsupported runtime.)
3. **Version: stay at 0.1.0 (a)** (chosen by the Product Owner on 2026-11-21). `VERSIONING.md`
   treats a dropped runtime as MAJOR, but 0.1.0 has never been published, so the first release
   simply ships with the new floor. (b, bump to 0.2.0, not chosen.)
4. **Missing Web Crypto: raise `SignatureVerificationError` (a)** (chosen by the Product Owner
   on 2026-11-21). Receivers already catch that type, and the request is still rejected.
   (b, leave the raw `ReferenceError`, not chosen.)
5. **CI matrix: Node 22, 24, 26 for the `js-sdk` job** (recommendation; this follows from
   decision 2 and mirrors the Python job, which tests its floor and a current interpreter). The
   single-version jobs (contract drift, release, examples) use the floor, 22. The PO can narrow
   it to 22 and 24 at Gate S.

## Capabilities

### New Capabilities
- `javascript-sdk`: the official JavaScript/TypeScript SDK's runtime support contract (the
  declared Node.js floor, which runtimes are tested, how the floor is documented) and how
  webhook verification and the realtime stream behave when a required platform API is missing.

### Modified Capabilities
<!-- none: webhook-delivery specifies the server-side signature scheme, which is unchanged -->

## Impact

- SDK code:
  - `sdks/javascript/src/webhooks.ts` (Web Crypto guard, doc comment);
  - `sdks/javascript/src/transport.ts`, `src/realtime.ts`, `src/resources/deliveries.ts`
    (error message and comment wording only).
- SDK manifest and docs: `sdks/javascript/package.json` (`engines`), `sdks/javascript/README.md`.
  `package-lock.json` mirrors `engines` in its root package entry, so that one line changes; it
  is regenerated with Node 22/npm 10 in a container, with no dependency changes.
- Tests:
  - `sdks/javascript/test/webhooks.test.ts`: missing Web Crypto rejects with
    `SignatureVerificationError`;
  - `sdks/javascript/test/realtime.test.ts`: the missing-`WebSocket` message names Node 22.
- CI and validation:
  - `.github/workflows/sdk-ci.yml`, `contract.yml`, `release-js.yml`;
  - `scripts/validate/sdk.sh` (Node 22 image plus the `node-floor` step);
  - `Taskfile.yml` (description) and `AGENTS.md` §8 (text).
- Docs and site: `docs/sdk-javascript.md`, `frontend/content/docs/sdk-javascript.mdx`,
  `frontend/lib/marketing/sdk-content.ts`.
- No API, OpenAPI, database, migration, Python SDK or server change.

## Approval

- Status: APPROVED
- Approved-by: Egzon Ameti 
- Date: 2026-11-21
