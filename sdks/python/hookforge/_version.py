"""Single source of truth for the SDK version and the pinned API version.

- ``__version__`` is the SDK's own SemVer (independent of the server version) and
  is read by hatchling at build time and reported in the ``User-Agent``.
- ``HOOKFORGE_API_VERSION`` is the frozen API path segment (``/api/v1``); the
  transport builds every request path from it. See ``sdks/VERSIONING.md``.
"""

__version__ = "0.1.0"
HOOKFORGE_API_VERSION = "v1"
