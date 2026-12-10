# SDK versioning contract

This is the version-pinning policy shared by both official SDKs (`sdks/python`,
`sdks/javascript`). It exists so integrators know exactly what a version bump
means and why an SDK upgrade does — or does not — track a server release.

## 1. SDK SemVer is independent of the server version

The SDKs follow [Semantic Versioning](https://semver.org/) on **their own
surface**, decoupled from the server's `version` (`0.1.0` today). The API
contract is frozen at `/api/v1`, so:

- **MAJOR** — a breaking change to the *SDK's* public surface (a renamed method,
  a changed signature, a dropped runtime). A future server `/api/v2` is a new
  SDK major, because pinning `/api/v1` is part of the contract (see §2).
- **MINOR** — new, backward-compatible SDK capability (a new resource method, a
  new option) that the frozen API already supports.
- **PATCH** — bug fixes, docs, dependency bumps; no surface change.

A server release does **not** force an SDK release, and vice versa. The SDK
majors track SDK-breaking changes, not server releases.

## 2. `/api/v1` is baked in

Both SDKs target `/api/v1` and hard-code that prefix — it is **not** a
configurable, moving target. The API version is a constant, not a parameter.
When the server ships a `/api/v2`, that is a new SDK **major** with its own
generated model/type layer, not a runtime switch on the existing client.

## 3. One `HOOKFORGE_API_VERSION` constant per SDK

Each SDK exposes a single, authoritative API-version constant so the pinned path
has exactly one source of truth:

| SDK | Constant | Value |
|---|---|---|
| Python | `hookforge.HOOKFORGE_API_VERSION` | `"v1"` |
| JS/TS | `HOOKFORGE_API_VERSION` (named export) | `"v1"` |

The transport builds every request path from this constant (`/api/{HOOKFORGE_API_VERSION}/…`);
nothing else in the SDK spells out the version. Separately, each package exposes
its own **package** version — Python `hookforge.__version__`, JS `VERSION` — which
is the SemVer above and is what the `User-Agent` reports
(`hookforge-python/<__version__>`, `hookforge-js/<VERSION>`).

## 4. Release tags

Publishing is driven by version tags, one namespace per package, so the two
SDKs release independently:

| Tag pattern | Triggers | Publishes to |
|---|---|---|
| `py-v*` (e.g. `py-v1.0.0`) | `release-python.yml` | PyPI (`hookforge`) |
| `js-v*` (e.g. `js-v1.0.0`) | `release-js.yml` | npm (`hookforge`) |

The tag version must match the package version in `pyproject.toml` /
`package.json`.

## 5. Compatibility promise

Within a given SDK major, upgrades are backward-compatible: existing calls keep
working, new capability arrives as minors, and deprecations are documented for
at least one minor before removal in the next major.

## Release security configuration

Both SDK publish jobs select the GitHub environment `release` and grant OIDC write
permission only to their publishing job. Repository administrators must configure
that environment's required reviewers and allowed release-tag rules, protect the
`py-v*` and `js-v*` tag namespaces, and bind the PyPI trusted publisher to this
environment. A YAML environment name alone does not enforce those external policies.
No release was published as part of the remediation.

Third-party Actions are pinned to full commits. Dependabot proposes reviewed updates;
validate the upstream source and SDK tests before merging an update.
