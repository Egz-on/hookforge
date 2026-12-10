"""FastAPI Cloud entrypoint.

The application imports its packages as top-level modules (``infrastructure``,
``presentation``, ...) with ``src`` on the path -- the Dockerfile does this via
``uvicorn --app-dir src``. FastAPI Cloud starts the app through the ``fastapi``
CLI instead, so put ``src`` on ``sys.path`` here and re-export the app.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "src"))

from presentation.api.main import app  # noqa: E402

__all__ = ["app"]
